'use client'

import type { SyncLink } from '@keepmint/core'
import { ClockIcon, RotateCwIcon, Trash2Icon, TriangleAlertIcon, WifiOffIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLibraryActions } from '@/components/library/library-actions'
import { needsRetry, STUCK_REASON, timeAgo } from '@/components/library/link-display'
import { useLibrary, useSyncStatus } from '@/components/library/use-library'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { SyncStatus } from '@/lib/sync-engine'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { openPanel, usePanel } from './panel-state'

export const OFFLINE_NOTE =
  'You’re offline. New saves stay on this device and sync automatically. Retrying needs a connection.'

const localDay = (t: number) => new Date(t).toDateString()

/** What the sync pill, the panel and the dashboard count. */
export function useSyncSummary() {
  const library = useLibrary()
  const status = useSyncStatus()
  const now = useNow()
  const links = Object.values(library.links)
  const waiting = links.filter((l) => l.pendingSync)
  const failed = links.filter((l) => needsRetry(l, now))
  // Other changes still on their way (edits, moves, deletes).
  const otherChanges = library.outbox.filter((e) => e.change.kind !== 'link.create').length
  const today = localDay(now)
  const syncedToday = links.filter(
    (l) => !l.pendingSync && localDay(Date.parse(l.savedAt)) === today,
  ).length
  return { ...library, status, now, waiting, failed, otherChanges, syncedToday }
}

function lastSyncText(status: SyncStatus, now: number) {
  if (!status.lastSyncAt) return status.online ? 'Syncing…' : 'Offline · not synced yet'
  const ago = timeAgo(new Date(status.lastSyncAt).toISOString(), now)
  const when =
    ago === 'Just now'
      ? 'just now'
      : new Date(status.lastSyncAt).toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        })
  return status.online ? `Last synced ${when}` : `Offline · last synced ${when}`
}

/** Top-bar pill: synced / offline · N waiting / N sync issues. Opens the panel. */
export function SyncPill() {
  const { status, waiting, failed, now } = useSyncSummary()
  const state = status.signedOut
    ? 'signedOut'
    : !status.online
      ? 'offline'
      : failed.length
        ? 'failed'
        : 'ok'
  const text =
    state === 'signedOut'
      ? 'Log in to sync'
      : state === 'offline'
        ? `Offline${waiting.length ? ` · ${waiting.length} waiting` : ''}`
        : state === 'failed'
          ? `${failed.length} sync ${failed.length === 1 ? 'issue' : 'issues'}`
          : status.syncing && waiting.length
            ? 'Syncing…'
            : status.lastSyncAt
              ? `Synced · ${timeAgo(new Date(status.lastSyncAt).toISOString(), now).toLowerCase()}`
              : 'Syncing…'
  return (
    <button
      type="button"
      onClick={() => openPanel('sync')}
      aria-label={`Sync status: ${text}. Open sync panel`}
      className={cn(
        'flex h-10 shrink-0 items-center gap-2 rounded-full border-2 border-border px-3 text-[13px] font-bold',
        state === 'offline' && 'bg-sky text-sticker-ink',
        state === 'failed' && 'bg-pink text-sticker-ink',
        state === 'signedOut' && 'bg-yellow text-sticker-ink',
        state === 'ok' && 'bg-card',
      )}
    >
      {state === 'offline' ? (
        <WifiOffIcon aria-hidden className="size-4" strokeWidth={2.4} />
      ) : (
        <span
          aria-hidden
          className={cn(
            'size-2.5 rounded-full border-[1.5px] border-sticker-ink',
            state === 'ok' ? 'bg-mint' : 'bg-white',
          )}
        />
      )}
      <span className="hidden tablet:inline">{text}</span>
    </button>
  )
}

/** "You're offline…" across the top of every app screen while there's no connection. */
export function OfflineBanner() {
  const { online } = useSyncStatus()
  if (online) return null
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 border-b-2 border-border bg-sky px-4 py-2.5 text-sm font-semibold text-sticker-ink tablet:px-7"
    >
      <WifiOffIcon aria-hidden className="size-4.5 shrink-0" strokeWidth={2.4} />
      <span>
        You’re offline. Your saved links still open, and anything new is kept on this device until
        you reconnect.
      </span>
    </div>
  )
}

function Tile({ value, label, className }: { value: number; label: string; className: string }) {
  return (
    <div className={cn('rounded-xl border-2 border-border p-2.5 text-sticker-ink', className)}>
      <div className="font-display text-xl font-extrabold">{value}</div>
      <div className="text-xs font-bold">{label}</div>
    </div>
  )
}

/** Synced today / waiting / failed, with Retry and Remove. */
export function SyncPanel() {
  const open = usePanel() === 'sync'
  const s = useSyncSummary()
  const actions = useLibraryActions()
  const { online } = s.status
  const retryAll = () => {
    for (const l of s.failed) void s.retryLink(l.id)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && openPanel(null)}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3.5 overflow-y-auto sm:max-w-115">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">Sync</DialogTitle>
          <DialogDescription className="text-[13px]">
            {lastSyncText(s.status, s.now)}
          </DialogDescription>
        </div>
        {!online && <p className="text-[13px] text-muted-foreground">{OFFLINE_NOTE}</p>}
        {s.status.signedOut && (
          <div className="flex flex-wrap items-center gap-2.5 rounded-[14px] border-2 border-border bg-yellow p-3 text-sticker-ink">
            <p className="min-w-0 flex-1 text-[13px] font-semibold">
              You’ve been logged out. Your changes are safe on this device and sync after you log in
              again.
            </p>
            <a href="/login?next=%2Fapp" className={buttonVariants({ size: 'sm' })}>
              Log in
            </a>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <Tile value={s.syncedToday} label="Synced today" className="bg-mint" />
          <Tile
            value={s.waiting.length}
            label="Waiting"
            className={s.waiting.length ? 'bg-sky' : 'bg-card text-foreground'}
          />
          <Tile
            value={s.failed.length}
            label="Failed"
            className={s.failed.length ? 'bg-pink' : 'bg-card text-foreground'}
          />
        </div>

        {s.failed.length > 0 && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold tracking-wider text-err-ink">
                FAILED · {s.failed.length}
              </span>
              <Button size="sm" variant="outline" disabled={!online} onClick={retryAll}>
                Retry all
              </Button>
            </div>
            {s.failed.map((l) => (
              <Row
                key={l.id}
                link={l}
                icon={<TriangleAlertIcon aria-hidden className="size-4" strokeWidth={2.4} />}
                iconClass="bg-pink"
                detail={l.failReason ?? STUCK_REASON}
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!online}
                  title={online ? undefined : 'Retrying needs a connection'}
                  onClick={() => void s.retryLink(l.id)}
                >
                  <RotateCwIcon aria-hidden />
                  Retry
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remove this link"
                  onClick={() => void actions.deleteLinks([l.id])}
                >
                  <Trash2Icon aria-hidden />
                </Button>
              </Row>
            ))}
          </section>
        )}

        {s.waiting.length > 0 && (
          <section className="flex flex-col gap-2">
            <span className="text-xs font-bold tracking-wider text-muted-foreground">
              {online ? 'SYNCING' : 'WAITING'} · {s.waiting.length}
            </span>
            {s.waiting.map((l) => (
              <Row
                key={l.id}
                link={l}
                icon={<ClockIcon aria-hidden className="size-4" strokeWidth={2.4} />}
                iconClass="bg-sky"
                detail={
                  online
                    ? 'Syncing…'
                    : `Saved ${timeAgo(l.savedAt, s.now).toLowerCase()} · syncs when you’re online`
                }
              />
            ))}
          </section>
        )}

        {s.otherChanges > 0 && (
          <p className="text-[13px] text-muted-foreground">
            {s.otherChanges} {s.otherChanges === 1 ? 'other change' : 'other changes'}{' '}
            {online ? 'syncing now.' : 'will sync when you’re online.'}
          </p>
        )}

        {!s.failed.length && !s.waiting.length && !s.otherChanges && (
          <div className="rounded-[14px] border-2 border-border bg-mint p-3.5 font-semibold text-sticker-ink">
            All caught up. Every link is synced and filed.
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Row({
  link,
  icon,
  iconClass,
  detail,
  children,
}: {
  link: SyncLink
  icon: ReactNode
  iconClass: string
  detail: string
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border-2 border-border p-2.5">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg border-2 border-border text-sticker-ink',
          iconClass,
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <strong className="truncate text-sm">{link.url.replace(/^https?:\/\//, '')}</strong>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      {children}
    </div>
  )
}
