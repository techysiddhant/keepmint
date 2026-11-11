'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

export type AdminAction =
  | { action: 'reset'; userIds: string[]; reason?: string | null }
  | { action: 'reset_at_limit'; reason?: string | null }
  | {
      action: 'limit'
      userIds: string[]
      limit: number | null
      duration: 'always' | 'today' | 'week'
      resetToday: boolean
      reason?: string | null
    }
  | { action: 'ai'; userId: string; enabled: boolean; reason?: string | null }
  | { action: 'suspend'; userId: string; suspended: boolean; reason?: string | null }
  | { action: 'kill_switch'; on: boolean; reason?: string | null }

/**
 * Runs an admin action (POST /api/admin), shows its result, then reloads the page's data.
 * Resolves the server's JSON on success, null on failure (a toast already explained).
 */
export function useAdminAction() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const run = async (body: AdminAction, done: string) => {
    setBusy(true)
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as {
        message?: string
        changed?: number
        skipped?: number
      }
      if (!res.ok) {
        toast.error(json.message ?? 'That didn’t work. Check your connection and try again.')
        return null
      }
      toast.success(done, {
        // A bulk change leaves owner and closed accounts alone: say how many.
        description: json.skipped
          ? `${json.skipped} ${json.skipped === 1 ? 'account was' : 'accounts were'} skipped (owner or closed).`
          : undefined,
      })
      router.refresh()
      return json
    } catch {
      toast.error('That didn’t work. Check your connection and try again.')
      return null
    } finally {
      setBusy(false)
    }
  }
  return { run, busy }
}
