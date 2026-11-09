'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { formatBytes } from '@/components/library/link-display'
import {
  useEngine,
  useLibrary,
  useOfflineCopies,
  useSyncStatus,
} from '@/components/library/use-library'
import { Button } from '@/components/ui/button'
import { OFFLINE_MODES, type OfflineMode } from '@/lib/local-db'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'

const MODE_TEXT: Record<OfflineMode, { label: string; desc: string }> = {
  all: { label: 'Everything I save', desc: 'Best for flights and patchy Wi-Fi.' },
  later: { label: 'Only Read later', desc: 'Saves space — just your reading queue.' },
  off: { label: 'Only when I choose', desc: 'Tap “Save for offline” on any link.' },
}

/** How much this browser lets the site keep (for the bar); null where it won't say. */
function useQuota() {
  const [quota, setQuota] = useState<number | null>(null)
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then((e) => setQuota(e.quota ?? null))
      .catch(() => {})
  }, [])
  return quota
}

/** Settings → Offline & storage: what's kept on this device so it works without internet. */
export function OfflineSettings() {
  const engine = useEngine()
  const { outbox, offlineMode, loaded } = useLibrary()
  const status = useSyncStatus()
  const copies = useOfflineCopies()
  const quota = useQuota()
  const now = useNow()
  const mode = loaded ? offlineMode : null
  const [confirmClear, setConfirmClear] = useState(false)

  const used = [...copies.values()].reduce((sum, c) => sum + c.bytes, 0)
  // The bar shows page copies against what the browser allows (capped at 1 GB to stay readable).
  const scale = Math.min(quota ?? 1024 ** 3, 1024 ** 3)
  const pct = used ? Math.max(1, Math.round((used / scale) * 100)) : 0

  const pick = async (next: OfflineMode) => {
    await engine.db.setMeta({ offlineMode: next })
    engine.copiesSettingChanged()
    toast(`Offline: ${MODE_TEXT[next].label.toLowerCase()}`)
  }

  const clear = async () => {
    const freed = used
    await engine.clearCopies()
    setConfirmClear(false)
    toast(`Cleared ${formatBytes(freed)}`)
  }

  const { lastSyncAt } = status
  const minutesAgo = lastSyncAt ? Math.round((now - lastSyncAt) / 60_000) : null
  const syncNote = !status.online
    ? 'Offline · syncs when you reconnect'
    : minutesAgo === null
      ? 'Not synced yet'
      : minutesAgo < 1
        ? 'Last synced just now'
        : `Last synced ${minutesAgo} ${minutesAgo === 1 ? 'minute' : 'minutes'} ago`

  return (
    <section
      aria-labelledby="h-off"
      className="flex flex-col gap-4 rounded-[20px] border-2 border-border bg-card p-5 tablet:p-6"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="h-off" className="font-display text-lg font-bold tracking-tight">
          Offline &amp; storage
        </h2>
        <span className="text-sm text-muted-foreground">
          What’s kept on this device so it works without internet.
        </span>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-bold">Save pages for offline automatically</legend>
        {OFFLINE_MODES.map((m) => (
          <label
            key={m}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-xl border-2 px-3.5 py-3',
              mode === m ? 'border-foreground bg-muted' : 'border-line',
            )}
          >
            <input
              type="radio"
              name="offline-mode"
              value={m}
              checked={mode === m}
              disabled={mode === null}
              onChange={() => void pick(m)}
              className="size-4 accent-primary"
            />
            <span className="flex flex-col">
              <strong className="text-[15px]">{MODE_TEXT[m].label}</strong>
              <span className="text-sm text-muted-foreground">{MODE_TEXT[m].desc}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-2 rounded-[14px] border-2 border-line p-3.5">
        <div className="flex flex-wrap justify-between gap-2">
          <strong>{used ? `${formatBytes(used)} of page copies` : 'Nothing stored offline'}</strong>
          <span className="text-[13px] text-muted-foreground">
            {used
              ? `${copies.size} ${copies.size === 1 ? 'page' : 'pages'} on this device`
              : 'Pages download as you save'}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Offline storage used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-3.5 overflow-hidden rounded-full border-[1.5px] border-border bg-card"
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-55 flex-1 flex-col">
          <strong className="text-[15px]">Clear offline copies</strong>
          <span className="text-sm text-muted-foreground">
            Frees up space. Your links stay — pages re-download when you open them.
          </span>
        </div>
        {confirmClear ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              Keep them
            </Button>
            <Button className="bg-pink text-sticker-ink" onClick={() => void clear()}>
              Yes, clear
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            className="text-err-ink"
            disabled={!used}
            onClick={() => setConfirmClear(true)}
          >
            Clear {used ? formatBytes(used) : ''}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-55 flex-1 flex-col">
          <strong className="text-[15px]">Sync</strong>
          <span className="text-sm text-muted-foreground">
            {syncNote}
            {outbox.length
              ? ` · ${outbox.length} ${outbox.length === 1 ? 'change' : 'changes'} waiting`
              : ''}
          </span>
        </div>
        <Button
          variant="outline"
          disabled={status.syncing || !status.online}
          onClick={() =>
            void engine.sync().then(() => {
              if (engine.getStatus().online) toast('Everything is synced')
            })
          }
        >
          {status.syncing ? 'Syncing…' : 'Sync now'}
        </Button>
      </div>

      <div className="flex flex-col">
        <strong className="text-[15px]">Log out</strong>
        <span className="text-sm text-muted-foreground">
          Logging out removes your library and offline copies from this device. They stay in your
          account.
        </span>
      </div>
    </section>
  )
}
