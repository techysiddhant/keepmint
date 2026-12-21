'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useEngine, useLibraryUser, useSyncStatus } from '@/components/library/use-library'
import { openPanel, usePanel } from '@/components/offline/panel-state'
import type { ImportJobView, ImportState } from '@/lib/import'

/** Per account, so another account on this device never sees this one's cached state. */
const importQueryKey = (userId: string) => ['import-state', userId] as const

/** Still saving links or waiting for AI results. */
export const isImportRunning = (job: Pick<ImportJobView, 'status'> | null | undefined) =>
  job?.status === 'saving' || job?.status === 'sorting'

/**
 * Import access and the latest import (needs a connection). While links are being saved
 * it's checked every few seconds; while only AI results are awaited (that can take hours)
 * once a minute.
 */
export function useImportState() {
  const { online } = useSyncStatus()
  const userId = useLibraryUser()
  return useQuery({
    queryKey: importQueryKey(userId),
    queryFn: async (): Promise<ImportState> => {
      const res = await fetch('/api/import', { cache: 'no-store' })
      if (!res.ok) throw new Error(`import state ${res.status}`)
      return res.json()
    },
    enabled: online,
    staleTime: 15_000,
    refetchInterval: (q) => {
      const status = q.state.data?.job?.status
      return status === 'saving' ? 4_000 : status === 'sorting' ? 60_000 : false
    },
  })
}

export function useRefreshImport() {
  const queryClient = useQueryClient()
  const userId = useLibraryUser()
  return () => queryClient.invalidateQueries({ queryKey: importQueryKey(userId) })
}

/**
 * Mounted once in the app: while an import runs, pulls the new links into the library as
 * they're saved and sorted, and says when it's finished (the dialog may be closed).
 */
export function ImportWatcher() {
  const { data } = useImportState()
  const engine = useEngine()
  // The dialog shows the summary itself when it's open.
  const dialogOpen = usePanel() === 'import'
  const job = data?.job
  const last = useRef<{
    id: string
    status: ImportJobView['status']
    read: number
    sorted: number
  } | null>(null)

  useEffect(() => {
    if (!job) return
    const prev = last.current
    last.current = { id: job.id, status: job.status, read: job.read, sorted: job.sortedByAi }
    if (!prev || prev.id !== job.id) return
    if (prev.read !== job.read || prev.sorted !== job.sortedByAi || prev.status !== job.status) {
      void engine.sync()
    }
    if (isImportRunning(prev) && job.status === 'done' && !dialogOpen) {
      toast.success(`Import finished: ${job.saved.toLocaleString()} links`, {
        description: job.sortedByAi
          ? `${job.sortedByAi.toLocaleString()} summarised and sorted by AI.`
          : undefined,
        action: { label: 'See summary', onClick: () => openPanel('import') },
      })
    }
  }, [job, engine, dialogOpen])

  return null
}
