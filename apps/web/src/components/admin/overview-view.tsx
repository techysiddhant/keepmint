'use client'

import type { LinkType } from '@keepmint/core'
import Link from 'next/link'
import { useState } from 'react'
import { LINK_TYPE_DISPLAY, timeAgo } from '@/components/library/link-display'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { getOverview } from '@/lib/admin/queries'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { useAdminAction } from './use-admin-action'

type Overview = Awaited<ReturnType<typeof getOverview>>

const fmt = (n: number) => n.toLocaleString()
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%')
const dayLabel = (day: string, long = false) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    ...(long
      ? { weekday: 'short', day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short' }),
  })

function Card({
  title,
  sub,
  children,
}: {
  title: string
  sub?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3.5 rounded-[20px] border-2 border-border bg-card p-5">
      <div className="flex flex-col">
        <h2 className="font-display text-[17px] font-bold tracking-tight">{title}</h2>
        {sub && <span className="text-[13px] text-muted-foreground">{sub}</span>}
      </div>
      {children}
    </section>
  )
}

export function OverviewView({ data }: { data: Overview }) {
  const { kpis, days, bands, health } = data
  const top = Math.max(1, ...days.map((d) => d.n))
  const [picked, setPicked] = useState<number | null>(null)
  const shown = picked !== null ? days[picked] : null
  const total = days.reduce((n, d) => n + d.n, 0)
  const mixTotal = data.mix.reduce((n, m) => n + m.n, 0)
  const bandTop = Math.max(1, ...bands.map((b) => b.n))
  const now = useNow()

  const kpiCards = [
    ['Beta users', fmt(kpis.users), `+${fmt(kpis.newThisWeek)} this week`],
    ['Active today', fmt(kpis.activeToday), `${pct(kpis.activeToday, kpis.users)} of users`],
    [
      'Links saved today',
      fmt(kpis.savesToday),
      kpis.activeToday
        ? `about ${Math.round(kpis.savesToday / kpis.activeToday)} per active user`
        : 'nobody active yet',
    ],
    ['AI sorts today', fmt(kpis.aiToday), `${pct(kpis.aiToday, kpis.savesToday)} of saves`],
    ['Hit the daily limit', fmt(kpis.hitLimit), `${pct(kpis.hitLimit, kpis.users)} of users`],
    [
      'Page reads failed',
      pct(kpis.failedToday, kpis.savesToday),
      `${fmt(kpis.failedToday)} links today`,
    ],
  ] as const

  return (
    <>
      <div className="flex justify-end">
        <nav
          aria-label="Time range"
          className="flex gap-1 rounded-xl border-2 border-border bg-card p-0.75"
        >
          {([7, 30] as const).map((r) => (
            <Link
              key={r}
              href={`/admin?range=${r}`}
              aria-current={data.range === r ? 'true' : undefined}
              className={cn(
                'flex h-9 items-center rounded-[9px] px-3.5 text-sm font-bold',
                data.range === r ? 'bg-foreground text-background' : 'hover:bg-muted',
              )}
            >
              {r} days
            </Link>
          ))}
        </nav>
      </div>

      <section
        aria-label="Key numbers"
        className="grid grid-cols-2 gap-3.5 tablet:grid-cols-3 desktop:grid-cols-6"
      >
        {kpiCards.map(([label, value, note], i) => (
          <div
            key={label}
            className={cn(
              'flex flex-col gap-1 rounded-2xl border-2 border-border p-4',
              i === 4 ? 'bg-yellow text-sticker-ink' : 'bg-card',
            )}
          >
            <span className={cn('text-[13px] font-bold', i !== 4 && 'text-muted-foreground')}>
              {label}
            </span>
            <span className="font-display text-[26px] leading-tight font-extrabold">{value}</span>
            <span className={cn('text-[13px] font-semibold', i !== 4 && 'text-muted-foreground')}>
              {note}
            </span>
          </div>
        ))}
      </section>

      <div className="grid items-start gap-6 desktop:grid-cols-2">
        <Card title="AI sorts per day" sub={`${fmt(total)} in the last ${data.range} days`}>
          <div aria-live="polite" className="flex min-h-7.5 items-baseline gap-2">
            <span className="font-display text-[22px] font-extrabold">
              {fmt(shown?.n ?? days.at(-1)?.n ?? 0)}
            </span>
            <span className="font-semibold text-muted-foreground">
              {shown ? dayLabel(shown.day, true) : 'today'}
            </span>
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: a chart's bars, not a form (no fieldset) */}
          <div
            role="group"
            aria-label={`AI sorts per day, last ${data.range} days, ${fmt(total)} in all.`}
            className="flex h-40 items-end gap-1"
            onMouseLeave={() => setPicked(null)}
          >
            {days.map((d, i) => (
              <button
                key={d.day}
                type="button"
                aria-label={`${dayLabel(d.day, true)}: ${fmt(d.n)}`}
                onMouseEnter={() => setPicked(i)}
                onFocus={() => setPicked(i)}
                onClick={() => setPicked(i)}
                className="flex h-full min-w-0 flex-1 flex-col justify-end"
              >
                <span
                  className={cn(
                    'block rounded-t-sm',
                    picked === i || (picked === null && i === days.length - 1)
                      ? 'bg-primary'
                      : 'bg-lilac',
                  )}
                  style={{ height: `${Math.max(2, (d.n / top) * 100)}%` }}
                />
              </button>
            ))}
          </div>
          <div aria-hidden className="flex justify-between text-[11px] text-muted-foreground">
            <span>{dayLabel(days[0]?.day ?? data.today)}</span>
            <span>Today</span>
          </div>
          <details className="text-[13px] text-muted-foreground">
            <summary className="cursor-pointer font-semibold">View as table</summary>
            <table className="mt-2 w-full max-w-85">
              <thead>
                <tr>
                  <th scope="col" className="py-1 text-left">
                    Day
                  </th>
                  <th scope="col" className="py-1 text-right">
                    AI sorts
                  </th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day} className="border-t border-line">
                    <td className="py-0.75">{dayLabel(d.day, true)}</td>
                    <td className="py-0.75 text-right">{fmt(d.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </Card>

        <Card
          title="Daily AI use per person"
          sub="How close people get to their daily limit · today"
        >
          <ul className="flex flex-col gap-2.5">
            {bands.map((b, i) => (
              <li
                key={b.label}
                className="grid grid-cols-[78px_minmax(0,1fr)_92px] items-center gap-2.5 text-sm"
              >
                <span className="font-semibold">{b.label}</span>
                <span className="h-4 overflow-hidden rounded-r-sm bg-muted">
                  <span
                    className={cn('block h-full rounded-r-sm', i === 5 ? 'bg-pink' : 'bg-lilac')}
                    style={{ width: `${(b.n / bandTop) * 100}%` }}
                  />
                </span>
                <span className="text-right">
                  <strong>{fmt(b.n)}</strong>{' '}
                  <span className="text-muted-foreground">{pct(b.n, kpis.users)}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="rounded-xl border-2 border-border bg-background px-3.5 py-3 text-sm">
            <strong>
              {kpis.hitLimit} {kpis.hitLimit === 1 ? 'person' : 'people'} hit the limit today.
            </strong>{' '}
            <span className="text-muted-foreground">
              They’re the best candidates for a paid plan later.
            </span>{' '}
            {kpis.hitLimit > 0 && (
              <Link
                href="/admin/usage?filter=hit"
                className="font-bold text-accent-ink underline underline-offset-3"
              >
                See who
              </Link>
            )}
          </div>
        </Card>
      </div>

      <div className="grid items-start gap-6 desktop:grid-cols-2">
        <Card title="System health">
          <HealthRow
            label="AI processing"
            detail={[
              health.avgMs !== null
                ? `Avg ${(health.avgMs / 1000).toFixed(1)} s per link`
                : 'No links processed today',
              health.queue
                ? `${fmt(health.queue.waiting)} waiting to be read`
                : 'Couldn’t count the waiting links',
            ].join(' · ')}
            sub={
              health.queue?.failed
                ? `${fmt(health.queue.failed)} stuck for 10+ minutes (re-queued daily, or users can tap Retry)`
                : undefined
            }
            status={!health.queue ? 'Check' : health.queue.waiting > 50 ? 'Watch' : 'Healthy'}
          />
          <HealthRow
            label="Reading pages"
            detail={`${fmt(kpis.failedToday)} failed today (${pct(kpis.failedToday, kpis.savesToday)})`}
            sub={
              health.failures.map((f) => `${f.reason.slice(0, 40)} ${f.n}`).join(' · ') || undefined
            }
            status={
              kpis.savesToday && kpis.failedToday / kpis.savesToday > 0.05 ? 'Watch' : 'Healthy'
            }
          />
          <HealthRow
            label="AI spend today"
            detail={`$${health.spendUsd.toFixed(2)} of the $${health.ceilingUsd.toFixed(2)} daily ceiling`}
            sub="At the ceiling, AI pauses for everyone until midnight UTC; links still save."
            status={
              health.spendUsd >= health.ceilingUsd
                ? 'Paused'
                : health.spendUsd >= health.ceilingUsd * 0.8
                  ? 'Watch'
                  : 'Healthy'
            }
          />
          <KillSwitch on={data.killSwitch} />
        </Card>

        <Card title="What people save" sub={`By link type · last ${data.range} days`}>
          {mixTotal ? (
            <>
              <div
                role="img"
                aria-label={data.mix
                  .map(
                    (m) =>
                      `${LINK_TYPE_DISPLAY[m.type as LinkType]?.label ?? m.type} ${pct(m.n, mixTotal)}`,
                  )
                  .join(', ')}
                className="flex h-6.5 gap-0.5 overflow-hidden rounded-md"
              >
                {data.mix.map((m) => (
                  <div
                    key={m.type}
                    title={`${LINK_TYPE_DISPLAY[m.type as LinkType]?.label ?? m.type}: ${pct(m.n, mixTotal)}`}
                    className={LINK_TYPE_DISPLAY[m.type as LinkType]?.bg ?? 'bg-muted'}
                    style={{ width: pct(m.n, mixTotal) }}
                  />
                ))}
              </div>
              <ul className="flex flex-col gap-2">
                {data.mix.map((m) => (
                  <li key={m.type} className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        'size-3 rounded-[3px] border border-border',
                        LINK_TYPE_DISPLAY[m.type as LinkType]?.bg,
                      )}
                    />
                    <span className="flex-1 font-semibold">
                      {LINK_TYPE_DISPLAY[m.type as LinkType]?.label ?? m.type}
                    </span>
                    <span className="font-bold">{fmt(m.n)}</span>
                    <span className="w-11 text-right text-muted-foreground">
                      {pct(m.n, mixTotal)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing saved in this period yet.</p>
          )}
          <div className="flex flex-col gap-2 border-t-2 border-line pt-3">
            <div className="flex items-baseline justify-between">
              <strong className="text-[15px]">Newest sign-ups</strong>
              <Link href="/admin/users?sort=new" className="text-sm font-bold text-accent-ink">
                All users →
              </Link>
            </div>
            {data.newest.map((u) => (
              <Link
                key={u.id}
                href={`/admin/users?user=${u.id}`}
                className="flex items-center gap-2.5 rounded-[10px] p-1.5 text-sm hover:bg-muted"
              >
                <span className="flex size-7.5 shrink-0 items-center justify-center rounded-full border-2 border-border bg-pink text-[13px] font-bold text-sticker-ink">
                  {u.name.trim().charAt(0).toUpperCase() || '?'}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <strong>{u.name}</strong>{' '}
                  <span className="text-muted-foreground">· {u.email}</span>
                </span>
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {now ? timeAgo(u.createdAt, now) : ''}
                </span>
              </Link>
            ))}
          </div>
        </Card>
      </div>
    </>
  )
}

const STATUS_BG: Record<string, string> = {
  Healthy: 'bg-mint',
  Watch: 'bg-yellow',
  Paused: 'bg-pink',
  Check: 'bg-pink',
}

function HealthRow({
  label,
  detail,
  sub,
  status,
}: {
  label: string
  detail: string
  sub?: string
  status: string
}) {
  return (
    <div className="flex items-start gap-3 border-t-2 border-line pt-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <strong>{label}</strong>
        <span className="text-sm text-muted-foreground">{detail}</span>
        {sub && <span className="text-[13px] text-muted-foreground">{sub}</span>}
      </div>
      <span
        className={cn(
          'shrink-0 rounded-full border-2 border-sticker-ink px-2.5 py-0.5 text-xs font-bold text-sticker-ink',
          STATUS_BG[status],
        )}
      >
        {status}
      </span>
    </div>
  )
}

/** AI off for everyone, with a confirm step (and an optional reason for the audit log). */
function KillSwitch({ on }: { on: boolean }) {
  const { run, busy } = useAdminAction()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const flip = async () => {
    const ok = await run(
      { action: 'kill_switch', on: !on, reason: reason.trim() || null },
      on ? 'AI is back on for everyone' : 'AI is off for everyone',
    )
    if (ok) {
      setAsking(false)
      setReason('')
    }
  }
  return (
    <div className="flex items-center gap-3 border-t-2 border-line pt-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <strong id="ks-l">Kill switch</strong>
        <span className="text-sm text-muted-foreground">
          {on
            ? 'AI is OFF for everyone. Links still save, without summaries or sorting.'
            : 'Turns AI off for everyone at once. Links still save.'}
        </span>
      </div>
      <Switch
        checked={on}
        aria-labelledby="ks-l"
        className="data-checked:bg-pink"
        onCheckedChange={() => setAsking(true)}
      />
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="gap-3.5 sm:max-w-110">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            {on ? 'Turn AI back on for everyone?' : 'Turn AI off for everyone?'}
          </DialogTitle>
          <DialogDescription>
            {on
              ? 'New links will be summarised and sorted again, within each person’s daily limit.'
              : 'From now on, every new link is saved without a summary or sorting, until you turn it back on.'}
          </DialogDescription>
          <label htmlFor="ks-why" className="text-sm font-bold">
            Reason{' '}
            <span className="font-medium text-muted-foreground">
              (optional, saved in the audit log)
            </span>
          </label>
          <Input
            id="ks-why"
            maxLength={140}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. AI provider outage"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              className={on ? undefined : 'bg-pink text-sticker-ink'}
              disabled={busy}
              onClick={() => void flip()}
            >
              {on ? 'Turn AI on' : 'Turn AI off'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
