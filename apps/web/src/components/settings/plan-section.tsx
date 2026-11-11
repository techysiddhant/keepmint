'use client'

import { GaugeIcon, TriangleAlertIcon } from 'lucide-react'
import { UsageBar } from '@/components/dashboard/shared'
import { useLibrary } from '@/components/library/use-library'
import type { SettingsData } from '@/lib/settings'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { Section } from './section'

/** Minutes until midnight in `timeZone`. */
function minutesToMidnight(now: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return 24 * 60 - (get('hour') * 60 + get('minute'))
}

const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })

/** Plan & usage: the free beta, today's AI sorts, the last 7 days and how the limit works. */
export function PlanSection({ data }: { data: SettingsData }) {
  const live = useLibrary().usage
  const now = useNow()
  // The library's usage updates with every sync; the page's copy is the fallback.
  const usage = live ?? data.usage
  const { limit } = usage
  const used = Math.min(usage.used, limit)
  const limitHit = usage.enabled && usage.used >= limit
  const mins = now ? minutesToMidnight(now, data.timezone) : null
  const resetIn = mins === null ? null : `${Math.floor(mins / 60)}h ${mins % 60}m`

  // Today's bar follows the live count (which can also go down, after an admin reset);
  // earlier days come from the server.
  const week = data.week.map((d, i) =>
    i === data.week.length - 1 ? { ...d, count: usage.used } : d,
  )
  const top = Math.max(limit, ...week.map((d) => d.count), 1)
  const daysHit = week.filter((d) => d.count >= limit).length

  return (
    <Section
      id="plan"
      icon={GaugeIcon}
      tile="bg-lilac"
      title="Plan & usage"
      description="What’s included while Keepmint is in beta."
    >
      <div className="flex flex-wrap items-center gap-3 rounded-[14px] border-2 border-border bg-yellow p-4 text-sticker-ink">
        <div className="flex min-w-65 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <strong className="font-display text-xl">Free beta</strong>
            <span className="rounded-full border-2 border-sticker-ink bg-white px-2.5 py-0.5 text-xs font-bold">
              Current plan
            </span>
          </span>
          <span className="text-sm">
            {limit} AI-sorted links a day · unlimited saving · offline on every device
          </span>
        </div>
        <span className="text-[13px] font-bold">No card needed</span>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong className="text-[15px]">AI sorting today</strong>
          <span className="font-display text-lg font-extrabold">
            {used}{' '}
            <span className="font-sans text-sm font-semibold text-muted-foreground">
              of {limit}
            </span>
          </span>
        </div>
        <UsageBar usage={usage} className="h-4" />
        <span className="text-[13px] font-semibold text-muted-foreground">
          {!usage.enabled
            ? 'AI sorting is turned off for your account. Links still save, sync and work offline.'
            : `${limitHit ? 'None left today' : `${limit - used} AI sorts left today`} · resets at midnight${
                resetIn ? ` (in ${resetIn})` : ''
              }`}
        </span>
      </div>

      {limitHit && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-[14px] border-2 border-border bg-pink p-3.5 text-sticker-ink"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border-2 border-sticker-ink bg-white">
            <TriangleAlertIcon aria-hidden className="size-4" strokeWidth={2.4} />
          </span>
          <div className="flex flex-col gap-0.5">
            <strong>You’ve used today’s {limit} AI sorts</strong>
            <span className="text-sm">
              {data.savedWithoutAiToday > 0 &&
                `Today ${data.savedWithoutAiToday} ${
                  data.savedWithoutAiToday === 1 ? 'link was' : 'links were'
                } saved without AI. `}
              Links you save now are kept, synced and work offline — they just won’t be summarised
              or sorted. You’ll find them in Unsorted.
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-bold">Last 7 days</span>
        <div
          role="img"
          aria-label={`AI sorts per day, last 7 days: ${week
            .map((d) => `${weekday(d.day)} ${d.count}`)
            .join(', ')}. Limit ${limit} a day.`}
          className="flex flex-col gap-1.5"
        >
          {/* Bars use 85% of the height at most, so the count above the tallest still fits. */}
          <div className="relative flex h-26 items-end gap-2">
            <div
              aria-hidden
              className="absolute inset-x-0 border-t-2 border-dashed border-line"
              style={{ bottom: `${(limit / top) * 85}%` }}
            >
              <span className="absolute -top-5 right-0 text-[11px] font-bold text-muted-foreground">
                {limit} limit
              </span>
            </div>
            {week.map((d, i) => (
              <div
                key={d.day}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              >
                <span className="text-[11px] font-bold text-muted-foreground">{d.count}</span>
                <span
                  className={cn(
                    'block w-full max-w-10 rounded-t-sm',
                    d.count >= limit
                      ? 'bg-pink'
                      : i === week.length - 1
                        ? 'bg-primary'
                        : 'bg-lilac',
                  )}
                  style={{ height: `${Math.max(2, (d.count / top) * 85)}%` }}
                />
              </div>
            ))}
          </div>
          <div aria-hidden className="flex gap-2">
            {week.map((d, i) => (
              <span
                key={d.day}
                className={cn(
                  'min-w-0 flex-1 text-center text-xs',
                  i === week.length - 1 ? 'font-bold text-foreground' : 'text-muted-foreground',
                )}
              >
                {i === week.length - 1 ? 'Today' : weekday(d.day)}
              </span>
            ))}
          </div>
        </div>
        <span className="text-[13px] text-muted-foreground">
          {daysHit
            ? `You hit the limit on ${daysHit} ${daysHit === 1 ? 'day' : 'days'} this week — links saved after that were kept without AI.`
            : 'You stayed under the limit every day this week.'}
        </span>
      </div>

      <div className="grid gap-2.5 tablet:grid-cols-3">
        {[
          [`First ${limit} each day`, 'Read, summarised and sorted by AI.'],
          ['After that', 'Still saved, synced and offline — no summary or sorting.'],
          ['Resets at midnight', `In your time zone (${data.timezone.replace(/_/g, ' ')}).`],
        ].map(([title, note]) => (
          <div
            key={title}
            className="flex flex-col gap-0.5 rounded-xl border-2 border-line px-3.5 py-3"
          >
            <strong className="text-sm">{title}</strong>
            <span className="text-[13px] text-muted-foreground">{note}</span>
          </div>
        ))}
      </div>
      <p className="text-[13px] text-muted-foreground">
        Paid plans with more AI sorting will come later. We’ll tell you well before anything
        changes.
      </p>
    </Section>
  )
}
