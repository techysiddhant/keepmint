import type { AdminUserRow } from '@/lib/admin/queries'
import { cn } from '@/lib/utils'

const AVATAR_BG = ['bg-pink', 'bg-yellow', 'bg-mint', 'bg-sky', 'bg-lilac']

/** A stable colour per person (from their id), as in the design's avatars. */
export function Avatar({ id, name, className }: { id: string; name: string; className?: string }) {
  const sum = [...id].reduce((n, c) => n + c.charCodeAt(0), 0)
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-border text-[13px] font-bold text-sticker-ink',
        AVATAR_BG[sum % AVATAR_BG.length],
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}

/** Account status for the badge: closed, suspended, AI off, owner/admin, or active. */
export function statusOf(u: AdminUserRow) {
  if (u.closed) return { label: 'Closed', bg: 'bg-muted' }
  if (u.waiting) return { label: 'Waiting', bg: 'bg-yellow' }
  if (u.banned) return { label: 'Suspended', bg: 'bg-pink' }
  if (!u.aiEnabled) return { label: 'AI off', bg: 'bg-yellow' }
  if (u.role.includes('owner')) return { label: 'Owner', bg: 'bg-lilac' }
  if (u.role.includes('admin')) return { label: 'Admin', bg: 'bg-lilac' }
  return { label: 'Active', bg: 'bg-mint' }
}

export function StatusBadge({ u }: { u: AdminUserRow }) {
  const s = statusOf(u)
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border-2 border-sticker-ink px-2.25 py-0.5 text-xs font-bold whitespace-nowrap text-sticker-ink',
        s.bg,
      )}
    >
      {s.label}
    </span>
  )
}

/** "12 / 50" with a small bar (pink at the limit). */
export function UsageMeter({ used, limit }: { used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  return (
    <span className="flex flex-col gap-1">
      <span className="text-[13px] font-bold">
        {used} / {limit.toLocaleString()}
      </span>
      <span className="block h-2 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            'block h-full',
            pct >= 100 ? 'bg-pink' : pct >= 80 ? 'bg-yellow' : 'bg-primary',
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
    </span>
  )
}

/**
 * The last day a dated limit covers, in that user's own time zone. A limit "until" their
 * midnight starting 12 Nov covers up to and including 11 Nov there.
 */
export function lastDayOf(until: string, timeZone: string) {
  return new Date(Date.parse(until) - 60_000).toLocaleDateString('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
  })
}

/** "Beta default", "Custom · no end date", "Custom · through 11 Nov". */
export function limitNote(u: AdminUserRow) {
  if (u.customLimit === null) return 'Beta default'
  if (!u.customUntil) return 'Custom · no end date'
  return `Custom · through ${lastDayOf(u.customUntil, u.timezone)}`
}
