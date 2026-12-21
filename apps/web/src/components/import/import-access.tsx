'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { useSyncStatus } from '@/components/library/use-library'
import { openPanel } from '@/components/offline/panel-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { ImportState } from '@/lib/import'
import { isImportRunning, useImportState, useRefreshImport } from './use-import'

/** The latest import counts as "done" for the checklist once its links are all saved. */
export const importDone = (s: ImportState | undefined) =>
  s?.job?.status === 'done' || s?.job?.status === 'sorting'

/** One line under "Import bookmarks", for the checklist and Settings. */
export function importStatusText(s: ImportState | undefined, online: boolean) {
  const job = s?.job
  if (job && isImportRunning(job) && job.status === 'saving') {
    return `Importing… ${job.read.toLocaleString()} of ${job.saved.toLocaleString()} links`
  }
  if (job && importDone(s)) {
    return `${job.saved.toLocaleString()} links imported${job.status === 'sorting' ? ', AI is still sorting some' : ''}.`
  }
  if (!s) {
    return online
      ? 'Bring everything over from Chrome, Firefox, Safari or Edge.'
      : 'Bring everything over from your browser. Needs a connection.'
  }
  switch (s.access) {
    case 'approved':
      return s.aiLeft
        ? `Unlocked. Includes ${s.aiLeft.toLocaleString()} AI sorts for your bookmarks.`
        : 'Unlocked. Bring everything over from your browser.'
    case 'requested':
      return 'Requested. We’ll email you when it’s ready.'
    case 'denied':
      return `Not this time.${s.request?.adminNote ? ` “${s.request.adminNote}”` : ''} You can ask again later.`
    default:
      return 'Bring everything over from Chrome, Firefox, Safari or Edge.'
  }
}

/** "Coming soon" until the user is let in. */
export function ImportSoonBadge() {
  const { data } = useImportState()
  if (data?.access === 'approved') return null
  return <Badge variant="secondary">Coming soon</Badge>
}

/** Request access → Requested → Import (or "Show progress" while one runs). */
export function ImportButton({ size = 'sm' }: { size?: 'sm' | 'default' }) {
  const { online } = useSyncStatus()
  const { data, isPending, isError, refetch } = useImportState()
  const [asking, setAsking] = useState(false)
  const variant = 'outline' as const

  if (!online) {
    return (
      <Button size={size} variant={variant} disabled>
        Needs a connection
      </Button>
    )
  }
  if (isError && !data) {
    return (
      <Button size={size} variant={variant} onClick={() => void refetch()}>
        Couldn’t load · Try again
      </Button>
    )
  }
  if (isPending || !data) {
    return (
      <Button size={size} variant={variant} disabled>
        Import
      </Button>
    )
  }
  if (data.access === 'approved') {
    return (
      <Button size={size} variant={variant} onClick={() => openPanel('import')}>
        {isImportRunning(data.job) && data.job?.status === 'saving' ? 'Show progress' : 'Import'}
      </Button>
    )
  }
  if (data.access === 'requested') {
    return (
      <Button size={size} variant={variant} disabled>
        Requested
      </Button>
    )
  }
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setAsking(true)}>
        {data.access === 'denied' ? 'Ask again' : 'Request access'}
      </Button>
      {asking && <RequestDialog onClose={() => setAsking(false)} />}
    </>
  )
}

function RequestDialog({ onClose }: { onClose: () => void }) {
  const refresh = useRefreshImport()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const send = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/import/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: message.trim() || null }),
      })
      if (!res.ok) throw new Error(`request ${res.status}`)
      const json = (await res.json()) as { approved?: boolean }
      toast.success(json.approved ? 'You already have access' : 'Request sent — we’ll email you')
      await refresh()
      onClose()
    } catch {
      toast.error('Couldn’t send that. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="gap-4 sm:max-w-110">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            Request bookmark import
          </DialogTitle>
          <DialogDescription>
            Importing is opening to beta users a few at a time. We’ll email you when yours is ready.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="imp-msg" className="text-sm font-bold">
            Anything we should know?{' '}
            <span className="font-medium text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id="imp-msg"
            rows={3}
            maxLength={500}
            placeholder="e.g. About 2,000 bookmarks from Chrome, mostly recipes and dev links"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void send()}>
            {busy ? 'Sending…' : 'Send request'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
