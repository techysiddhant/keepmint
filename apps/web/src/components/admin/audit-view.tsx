'use client'

import { DownloadIcon } from 'lucide-react'
import { useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import type { AuditCategory, AuditRow, listAudit } from '@/lib/admin/queries'
import { cn } from '@/lib/utils'
import { AdminHeading } from './admin-shell'
import { ACTION_BG, ACTION_NAME, describeAudit } from './audit-text'
import { useQueryState, useSearchParam } from './use-query-state'
import { FilterChips, SearchField } from './users-view'

type Data = Awaited<ReturnType<typeof listAudit>>

const CATEGORIES: { key: AuditCategory; label: string }[] = [
  { key: 'all', label: 'All changes' },
  { key: 'limit', label: 'Limit changes' },
  { key: 'reset', label: 'Usage resets' },
  { key: 'ai', label: 'AI on / off' },
  { key: 'status', label: 'Account status' },
  { key: 'import', label: 'Imports' },
  { key: 'signup', label: 'Sign-ups' },
  { key: 'system', label: 'Kill switch' },
]

const json = (v: Record<string, unknown> | null) =>
  v
    ? Object.entries(v)
        .map(([k, x]) => `${k}: ${x === null ? 'default' : String(x)}`)
        .join(', ')
    : '—'

export function AuditView({
  data,
  q,
  actor,
  range,
  category,
  adminTz,
}: {
  data: Data
  q: string
  actor: string
  range: string
  /** From the address, applied on the server (so older entries are included too). */
  category: AuditCategory
  adminTz: string
}) {
  const { set, params } = useQueryState()
  const [open, setOpen] = useState<number | null>(null)
  const [search, setSearch] = useSearchParam(q, (v) => set({ q: v }))
  const counts = data.counts
  const list = data.list

  // Grouped by day, in the admin's own time zone.
  const dayOf = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', {
      timeZone: adminTz,
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    })
  const groups: { day: string; rows: AuditRow[] }[] = []
  for (const e of list) {
    const day = dayOf(e.createdAt)
    const g = groups.at(-1)
    if (g?.day === day) g.rows.push(e)
    else groups.push({ day, rows: [e] })
  }
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-GB', {
      timeZone: adminTz,
      hour: '2-digit',
      minute: '2-digit',
    })

  const exportUrl = `/api/admin/audit/export?${new URLSearchParams({
    category,
    actor,
    range,
    q: params.get('q') ?? '',
  }).toString()}`

  return (
    <>
      <AdminHeading
        title="Audit log"
        sub="Every change an admin makes to a user’s usage, limit or account. Entries can’t be edited or deleted."
      >
        <a href={exportUrl} download className={buttonVariants({ variant: 'outline' })}>
          <DownloadIcon aria-hidden />
          Export CSV
        </a>
      </AdminHeading>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChips
          label="Filter by action"
          options={CATEGORIES}
          current={category}
          counts={counts}
          onPick={(c) => set({ category: c === 'all' ? null : c })}
        />
        <span className="flex-1" />
        <div className="flex flex-wrap gap-2">
          <label htmlFor="a-admin" className="sr-only">
            Admin
          </label>
          <select
            id="a-admin"
            value={actor}
            onChange={(e) => set({ actor: e.target.value === 'all' ? null : e.target.value })}
            className="h-10 rounded-xl border-2 border-border bg-card pr-8 pl-3 text-sm font-bold"
          >
            <option value="all">All admins</option>
            {data.actors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <label htmlFor="a-range" className="sr-only">
            Time range
          </label>
          <select
            id="a-range"
            value={range}
            onChange={(e) => set({ range: e.target.value === '30' ? null : e.target.value })}
            className="h-10 rounded-xl border-2 border-border bg-card pr-8 pl-3 text-sm font-bold"
          >
            <option value="1">Today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="all">All time</option>
          </select>
        </div>
        <SearchField
          id="a-search"
          label="Search by user, reason or event ID"
          placeholder="User, reason or event ID"
          value={search}
          onChange={setSearch}
        />
      </div>

      {groups.length === 0 ? (
        <div className="rounded-[18px] border-2 border-dashed border-line px-5 py-8 text-center text-muted-foreground">
          No changes match.
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.day} aria-label={g.day} className="flex flex-col gap-2">
            <h2 className="flex items-baseline gap-2 font-display text-[15px] font-bold">
              {g.day}
              <span className="font-sans text-[13px] font-semibold text-muted-foreground">
                {g.rows.length} {g.rows.length === 1 ? 'change' : 'changes'}
              </span>
            </h2>
            <ul className="overflow-hidden rounded-[18px] border-2 border-border bg-card">
              {g.rows.map((e, i) => {
                const d = describeAudit(e)
                const isOpen = open === e.id
                return (
                  <li
                    key={e.id}
                    className={cn(i > 0 && 'border-t-2 border-line', isOpen && 'bg-muted')}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`ev-${e.id}`}
                      onClick={() => setOpen(isOpen ? null : e.id)}
                      className="flex w-full items-start gap-3 px-4 py-3.5 text-left text-sm"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'size-8.5 shrink-0 rounded-[10px] border-2 border-sticker-ink',
                          ACTION_BG[e.action] ?? 'bg-muted',
                        )}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.75">
                        <span className="text-[15px]">
                          <strong>{d.actor}</strong> {d.text}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                          <span className="font-bold text-foreground">{d.change}</span>
                          {e.reason && <span>· “{e.reason}”</span>}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end text-[13px] text-muted-foreground">
                        <span className="font-bold text-foreground">{time(e.createdAt)}</span>
                        <span>#{e.id}</span>
                      </span>
                    </button>
                    {isOpen && (
                      <div
                        id={`ev-${e.id}`}
                        className="mx-4 mb-4 rounded-[14px] border-2 border-border bg-background p-3.5"
                      >
                        <dl className="grid gap-x-4.5 gap-y-2.5 text-sm tablet:grid-cols-2">
                          {[
                            ['Event ID', `#${e.id}`],
                            [
                              'When',
                              new Date(e.createdAt).toLocaleString('en-GB', { timeZone: adminTz }),
                            ],
                            ['Admin', `${e.actorEmail}${e.actorRole ? ` (${e.actorRole})` : ''}`],
                            ['Action', ACTION_NAME[e.action] ?? e.action],
                            [
                              'User',
                              e.targetEmail ??
                                (e.action.startsWith('kill_switch') ? 'Everyone' : '—'),
                            ],
                            ['Before', json(e.before)],
                            ['After', json(e.after)],
                            ['Reason', e.reason ?? '—'],
                          ].map(([k, v]) => (
                            <div key={k} className="flex min-w-0 flex-col">
                              <dt className="text-xs font-bold text-muted-foreground">{k}</dt>
                              <dd className="font-semibold wrap-anywhere">{v}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
      <p className="text-[13px] text-muted-foreground">
        Audit entries are kept indefinitely and can’t be changed. Changes the system makes, like the
        midnight reset, aren’t listed.
        {data.list.length >= 500 && ' Showing the latest 500; export for the full list.'}
      </p>
    </>
  )
}
