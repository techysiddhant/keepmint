'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { UnemailedRow, WaitingRow } from '@/lib/admin/queries'
import { cn } from '@/lib/utils'
import { useAdminAction } from './use-admin-action'
import { Avatar } from './user-bits'

const MAX_LIMIT = 10_000
/** Most accounts approved in one go (one request, one batch of emails). */
const MAX_AT_ONCE = 100

type Data = { limit: number; used: number; waiting: WaitingRow[]; unemailed: UnemailedRow[] }

/** The sign-up limit and the waitlist: approve people (they get an email) or change the limit. */
export function SignupsView({ data, adminTz }: { data: Data; adminTz: string }) {
  const { run, busy } = useAdminAction()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState<string[] | null>(null)
  const [editing, setEditing] = useState(false)
  const free = Math.max(0, data.limit - data.used)
  const pct = data.limit ? Math.min(100, Math.round((data.used / data.limit) * 100)) : 100
  const when = (iso: string) =>
    new Date(iso).toLocaleString('en-GB', {
      timeZone: adminTz,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else if (next.size < MAX_AT_ONCE) next.add(id)
    setSelected(next)
  }

  const approve = async (ids: string[]) => {
    const one = ids.length === 1 ? data.waiting.find((w) => w.id === ids[0]) : null
    const res = await run(
      { action: 'signup_approve', userIds: ids },
      one ? `${one.name || one.email} is in` : `${ids.length} people approved`,
    )
    if (res) {
      setSelected(new Set())
      setConfirm(null)
    }
  }

  // Approving past the limit is allowed, but asked about first.
  const ask = (ids: string[]) => (ids.length > free ? setConfirm(ids) : void approve(ids))

  return (
    <>
      <section
        aria-labelledby="places-h"
        className="flex flex-wrap items-center gap-4 rounded-[20px] border-2 border-border bg-card p-4.5"
      >
        <div className="flex min-w-60 flex-1 flex-col gap-2">
          <h2 id="places-h" className="font-display text-lg font-bold tracking-tight">
            {data.used.toLocaleString()} of {data.limit.toLocaleString()} places used
          </h2>
          <div
            role="progressbar"
            aria-label="Places used"
            aria-valuemin={0}
            aria-valuemax={data.limit}
            aria-valuenow={data.used}
            className="h-3 overflow-hidden rounded-full border-2 border-border"
          >
            <div
              className={cn('h-full', pct >= 100 ? 'bg-pink' : pct >= 80 ? 'bg-yellow' : 'bg-mint')}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-sm text-muted-foreground">
            {free > 0
              ? `${free.toLocaleString()} ${free === 1 ? 'place' : 'places'} left: new sign-ups get in straight away${data.waiting.length ? ', ahead of the waitlist' : ''}.`
              : 'Full: new sign-ups join the waitlist below until you approve them.'}{' '}
            A freed place (or a raised limit) goes to the next new sign-up; people on the waitlist
            wait for you to approve them. Admins, closed accounts and sign-ups that never verified
            their email don’t take a place.
          </span>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => setEditing(true)}>
          Change limit
        </Button>
      </section>

      {data.unemailed.length > 0 && (
        <section
          aria-labelledby="unsent-h"
          className="flex flex-col gap-3 rounded-[20px] border-2 border-sticker-ink bg-yellow p-4.5 text-sticker-ink"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <h2 id="unsent-h" className="font-display text-lg font-bold tracking-tight">
                Approved, but not told yet ({data.unemailed.length})
              </h2>
              <span className="text-sm">
                Their “You’re in” email didn’t send. They can log in, but don’t know it yet.
              </span>
            </div>
            <Button
              disabled={busy}
              onClick={() =>
                void run(
                  { action: 'signup_resend', userIds: data.unemailed.map((u) => u.id) },
                  'Emails sent again',
                )
              }
            >
              Send {data.unemailed.length === 1 ? 'it' : `all ${data.unemailed.length}`} again
            </Button>
          </div>
          <ul className="flex flex-col gap-1 text-sm">
            {data.unemailed.map((u) => (
              <li key={u.id} className="truncate">
                <strong>{u.name || u.email}</strong> · {u.email} · approved {when(u.approvedAt)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="wait-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="wait-h" className="font-display text-lg font-bold tracking-tight">
            Waitlist{data.waiting.length ? ` (${data.waiting.length.toLocaleString()})` : ''}
          </h2>
          {data.waiting.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  setSelected(
                    selected.size
                      ? new Set()
                      : new Set(data.waiting.slice(0, MAX_AT_ONCE).map((w) => w.id)),
                  )
                }
              >
                {selected.size
                  ? 'Clear selection'
                  : `Select the oldest ${Math.min(MAX_AT_ONCE, data.waiting.length)}`}
              </Button>
              <Button
                size="sm"
                disabled={busy || !selected.size}
                onClick={() => ask([...selected])}
              >
                Approve {selected.size || ''} selected
              </Button>
            </div>
          )}
        </div>
        {data.waiting.length ? (
          <ul className="flex flex-col overflow-hidden rounded-[20px] border-2 border-border bg-card">
            {data.waiting.map((w, i) => (
              <li
                key={w.id}
                className="flex flex-wrap items-center gap-3 border-t-2 border-line px-4 py-3 first:border-t-0"
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${w.name || w.email}`}
                  checked={selected.has(w.id)}
                  onChange={() => toggle(w.id)}
                  className="size-4.5 accent-primary"
                />
                <Avatar id={w.id} name={w.name || w.email} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <strong className="truncate">
                    <span className="mr-1.5 text-muted-foreground">#{i + 1}</span>
                    {w.name || w.email}
                  </strong>
                  <span className="truncate text-[13px] text-muted-foreground">
                    {w.email} · signed up {when(w.createdAt)}
                    {w.emailVerified ? '' : ' · email not verified yet'}
                  </span>
                </div>
                <Button size="sm" disabled={busy} onClick={() => ask([w.id])}>
                  Approve
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-[20px] border-2 border-dashed border-line p-8 text-center text-muted-foreground">
            Nobody is waiting. Once the places are used up, new sign-ups show up here.
          </div>
        )}
      </section>

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && !busy && setConfirm(null)}>
          <DialogContent className="gap-4 sm:max-w-110">
            <div className="flex flex-col gap-0.5 pr-8">
              <DialogTitle className="font-display text-lg font-bold tracking-tight">
                Go past the limit?
              </DialogTitle>
              <DialogDescription>
                {free
                  ? `Only ${free} ${free === 1 ? 'place is' : 'places are'} left, so approving ${confirm.length} takes you to ${data.used + confirm.length} of ${data.limit}.`
                  : `All ${data.limit} places are used, so approving takes you to ${data.used + confirm.length} of ${data.limit}.`}{' '}
                New sign-ups keep waiting until there’s room. They each get a “You’re in” email.
              </DialogDescription>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={() => void approve(confirm)}>
                {busy ? 'Approving…' : `Approve ${confirm.length}`}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {editing && (
        <LimitDialog current={data.limit} used={data.used} onClose={() => setEditing(false)} />
      )}
    </>
  )
}

function LimitDialog({
  current,
  used,
  onClose,
}: {
  current: number
  used: number
  onClose: () => void
}) {
  const { run, busy } = useAdminAction()
  const [value, setValue] = useState(String(current))
  const n = Number(value)
  const error =
    !value.trim() || !Number.isInteger(n) || n < 1 || n > MAX_LIMIT
      ? `Use a whole number from 1 to ${MAX_LIMIT.toLocaleString()}.`
      : null
  const save = async () => {
    if (error) return
    const res = await run(
      { action: 'signup_limit', limit: n },
      `Sign-up limit is now ${n.toLocaleString()}`,
    )
    if (res) onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="gap-4 sm:max-w-110">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            Change the sign-up limit
          </DialogTitle>
          <DialogDescription>
            How many accounts get in without waiting. People already on the waitlist stay there
            until you approve them. Saved in the audit log.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="su-limit" className="text-sm font-bold">
            Accounts
          </label>
          <Input
            id="su-limit"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_LIMIT}
            className="w-36"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby="su-limit-help"
          />
          <span
            id="su-limit-help"
            aria-live="polite"
            className={cn(
              'text-[13px] font-semibold',
              error ? 'text-err-ink' : 'text-muted-foreground',
            )}
          >
            {error ??
              (n < used
                ? `${used} are already in: nobody loses access, but new sign-ups wait until fewer than ${n} remain.`
                : `${(n - used).toLocaleString()} new ${n - used === 1 ? 'account' : 'accounts'} will get in straight away.`)}
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={Boolean(error) || busy || n === current} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save limit'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
