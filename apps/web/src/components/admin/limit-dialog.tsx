'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useAdminAction } from './use-admin-action'

export type LimitTarget = { id: string; name: string; used: number; limit: number }

const MAX = 5000
const DURATIONS = [
  { key: 'always', label: 'Until I change it', sub: 'Stays until you set it back' },
  { key: 'today', label: 'Just today', sub: 'Back to the default at their midnight' },
  { key: 'week', label: 'For 7 days', sub: 'Back to the default after a week' },
] as const

/** Change limit: presets or a number, how long, a reason for the audit log, reset today. */
export function LimitDialog({
  targets,
  defaultLimit,
  onClose,
}: {
  targets: LimitTarget[]
  defaultLimit: number
  /** `saved`: the change went through (a bulk selection can be cleared). */
  onClose: (saved: boolean) => void
}) {
  const { run, busy } = useAdminAction()
  const one = targets.length === 1 ? targets[0] : null
  const [value, setValue] = useState(String(one?.limit ?? defaultLimit))
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]['key']>('always')
  const [reason, setReason] = useState('')
  const [resetToday, setResetToday] = useState(false)

  const n = Number(value)
  const error =
    !value.trim() || !Number.isInteger(n) || n < 1 || n > MAX
      ? `Use a whole number from 1 to ${MAX.toLocaleString()}.`
      : null
  const presets = [defaultLimit, defaultLimit * 2, defaultLimit * 5, defaultLimit * 10]
  const help = error
    ? error
    : one
      ? `${one.name.split(' ')[0]} has used ${one.used} today, so ${Math.max(0, n - (resetToday ? 0 : one.used)).toLocaleString()} more AI sorts are left today.`
      : `Applies to all ${targets.length} selected users.`

  const save = async () => {
    if (error) return
    // The default with no end date is "no custom limit": stored as such, so a later change
    // to the beta default applies to them too.
    const limit = n === defaultLimit && duration === 'always' ? null : n
    const res = await run(
      {
        action: 'limit',
        userIds: targets.map((t) => t.id),
        limit,
        duration,
        resetToday,
        reason: reason.trim() || null,
      },
      one
        ? `${one.name}’s limit is now ${n.toLocaleString()} a day`
        : `Limit changed for ${targets.length} users`,
    )
    if (res) onClose(true)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="gap-4 sm:max-w-120">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            {one ? 'Change daily AI limit' : `Change limit for ${targets.length} users`}
          </DialogTitle>
          <DialogDescription>
            {one
              ? `${one.name} · now ${one.limit.toLocaleString()} a day`
              : 'Everyone selected gets the same limit'}
          </DialogDescription>
        </div>

        <div className="flex flex-col gap-2">
          <span id="lim-p" className="text-sm font-bold">
            New daily limit
          </span>
          <div role="radiogroup" aria-labelledby="lim-p" className="grid grid-cols-4 gap-2">
            {presets.map((p) => (
              // biome-ignore lint/a11y/useSemanticElements: preset buttons, as in the design
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={n === p}
                onClick={() => setValue(String(p))}
                className={cn(
                  'flex flex-col items-center rounded-xl border-2 border-border py-2 font-bold',
                  n === p ? 'bg-foreground text-background' : 'hover:bg-muted',
                )}
              >
                {p.toLocaleString()}
                <span className="text-[11px] font-semibold opacity-75">
                  {p === defaultLimit ? 'Default' : ' '}
                </span>
              </button>
            ))}
          </div>
          <label htmlFor="lim-num" className="mt-1 text-sm font-bold">
            Or type a number
          </label>
          <div className="flex items-center gap-2.5">
            <Input
              id="lim-num"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX}
              className="w-32"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby="lim-help"
            />
            <span className="text-sm text-muted-foreground">AI sorts a day</span>
          </div>
          <span
            id="lim-help"
            aria-live="polite"
            className={cn(
              'text-[13px] font-semibold',
              error ? 'text-err-ink' : 'text-muted-foreground',
            )}
          >
            {help}
          </span>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">How long</legend>
          {DURATIONS.map((d) => (
            <label
              key={d.key}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-xl border-2 px-3.5 py-2.5',
                duration === d.key ? 'border-foreground bg-muted' : 'border-line',
              )}
            >
              <input
                type="radio"
                name="lim-dur"
                checked={duration === d.key}
                onChange={() => setDuration(d.key)}
                className="size-4 accent-primary"
              />
              <span className="flex flex-col">
                <strong className="text-sm">{d.label}</strong>
                <span className="text-[13px] text-muted-foreground">{d.sub}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="lim-why" className="text-sm font-bold">
            Reason{' '}
            <span className="font-medium text-muted-foreground">
              (optional, saved in the audit log)
            </span>
          </label>
          <Textarea
            id="lim-why"
            rows={2}
            maxLength={140}
            placeholder="e.g. Beta tester, partner pilot"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        <div className="flex items-start gap-3">
          <Checkbox
            id="lim-reset"
            aria-labelledby="lim-reset-l"
            checked={resetToday}
            onCheckedChange={(c) => setResetToday(c)}
          />
          <label id="lim-reset-l" htmlFor="lim-reset" className="flex cursor-pointer flex-col">
            <strong className="text-sm">Also reset today’s usage</strong>
            <span className="text-[13px] text-muted-foreground">Start them from 0 right now</span>
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button disabled={Boolean(error) || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save limit'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
