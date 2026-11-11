'use client'

import { CheckIcon, GaugeIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { timeAgo } from '@/components/library/link-display'
import { Button } from '@/components/ui/button'
import type { AdminUserRow, AuditRow, listUsage, UsageFilter } from '@/lib/admin/queries'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { AdminHeading } from './admin-shell'
import { describeAudit } from './audit-text'
import { LimitDialog, type LimitTarget } from './limit-dialog'
import { useAdminAction } from './use-admin-action'
import { useQueryState, useSearchParam } from './use-query-state'
import { Avatar, limitNote, UsageMeter } from './user-bits'
import { FilterChips, Pager, SearchField } from './users-view'

type Data = Awaited<ReturnType<typeof listUsage>>

const FILTERS: { key: UsageFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'hit', label: 'At limit' },
  { key: 'near', label: '80%+ used' },
  { key: 'custom', label: 'Custom limit' },
]

/** "10 h 20 m" until midnight in `tz`. */
function untilMidnight(now: number, tz: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const mins = 24 * 60 - (get('hour') * 60 + get('minute'))
  return `${Math.floor(mins / 60)} h ${mins % 60} m`
}

const SelectBox = ({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) => (
  // biome-ignore lint/a11y/useSemanticElements: the design's square select box
  <button
    type="button"
    role="checkbox"
    aria-checked={on}
    aria-label={label}
    onClick={onClick}
    className={cn(
      'flex size-6 shrink-0 items-center justify-center rounded-[7px] border-2 border-border',
      on && 'bg-foreground text-background',
    )}
  >
    {on && <CheckIcon aria-hidden className="size-3.5" strokeWidth={3} />}
  </button>
)

export function UsageView({
  data,
  q,
  filter,
  recent,
  adminTz,
}: {
  data: Data
  q: string
  filter: UsageFilter
  recent: AuditRow[]
  adminTz: string
}) {
  const { set } = useQueryState()
  const now = useNow()
  const { run, busy } = useAdminAction()
  const [search, setSearch] = useSearchParam(q, (v) => set({ q: v, page: null }))
  // Selected rows by id, with their data, so a selection made across pages or filters keeps
  // every user (and the change-limit dialog targets all of them).
  const [selected, setSelected] = useState<Map<string, AdminUserRow>>(new Map())
  const [limitFor, setLimitFor] = useState<LimitTarget[] | null>(null)
  const pageIds = data.users.map((u) => u.id)
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const s = data.summary

  const toggle = (u: AdminUserRow) => {
    const next = new Map(selected)
    if (next.has(u.id)) next.delete(u.id)
    else next.set(u.id, u)
    setSelected(next)
  }
  const target = (u: AdminUserRow): LimitTarget => ({
    id: u.id,
    name: u.name,
    used: u.used,
    limit: u.limit,
  })
  const selectedRows = [...selected.values()]
  const reset = async (ids: string[], label: string) => {
    const res = await run({ action: 'reset', userIds: ids }, label)
    if (res) setSelected(new Map())
  }

  return (
    <>
      <AdminHeading
        title="AI usage"
        sub={`Today’s usage resets at each person’s midnight${now ? ` · yours is in ${untilMidnight(now, adminTz)}` : ''}`}
      >
        <Button
          className="bg-yellow text-sticker-ink"
          disabled={!data.atLimitIds.length || busy}
          onClick={() =>
            void run(
              { action: 'reset_at_limit' },
              `Reset ${data.atLimitIds.length} ${data.atLimitIds.length === 1 ? 'person' : 'people'} at the limit`,
            )
          }
        >
          Reset everyone at the limit ({data.atLimitIds.length})
        </Button>
      </AdminHeading>

      <section aria-label="Usage summary" className="grid grid-cols-2 gap-3.5 desktop:grid-cols-4">
        {[
          [
            'AI sorts used today',
            s.used.toLocaleString(),
            `of ${s.capacity.toLocaleString()} available`,
          ],
          ['At the limit', String(s.atLimit), 'saving without AI now'],
          ['80%+ used', String(s.near), 'likely to hit it today'],
          ['Custom limits', String(s.custom), 'set by an admin'],
        ].map(([label, value, note], i) => (
          <div
            key={label}
            className={cn(
              'flex flex-col gap-1 rounded-2xl border-2 border-border p-4',
              i === 1 ? 'bg-yellow text-sticker-ink' : 'bg-card',
            )}
          >
            <span className={cn('text-[13px] font-bold', i !== 1 && 'text-muted-foreground')}>
              {label}
            </span>
            <span className="font-display text-[26px] leading-tight font-extrabold">{value}</span>
            <span className={cn('text-[13px] font-semibold', i !== 1 && 'text-muted-foreground')}>
              {note}
            </span>
          </div>
        ))}
      </section>

      <div className="flex items-center gap-3.5 rounded-2xl border-2 border-dashed border-border px-4 py-3.5">
        <span className="flex size-9.5 shrink-0 items-center justify-center rounded-[11px] border-2 border-border bg-lilac text-sticker-ink">
          <GaugeIcon aria-hidden className="size-4.5" />
        </span>
        <span className="flex flex-col">
          <strong>Beta default: {data.defaultLimit} AI sorts a day</strong>
          <span className="text-sm text-muted-foreground">
            Everyone gets this unless you set a custom limit. Links over the limit are still saved,
            just without AI.
          </span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChips
          label="Filter by usage"
          options={FILTERS}
          current={filter}
          counts={data.counts}
          onPick={(f) => set({ filter: f === 'all' ? null : f, page: null })}
        />
        <span className="flex-1" />
        <SearchField id="g-search" label="Search users" value={search} onChange={setSearch} />
      </div>

      {selected.size > 0 && (
        <section
          aria-label="Bulk actions"
          className="sticky top-18 z-5 flex flex-wrap items-center gap-2.5 rounded-[14px] border-2 border-border bg-sticker-ink px-4 py-2.5 text-white shadow-[4px_4px_0_var(--color-violet)]"
        >
          <strong className="flex-1">{selected.size} selected</strong>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void reset([...selected.keys()], `Reset usage for ${selected.size} users`)
            }
            className="h-9 rounded-[10px] border-2 border-white px-3 text-[13px] font-bold"
          >
            Reset usage
          </button>
          <button
            type="button"
            disabled={!selectedRows.length}
            onClick={() => setLimitFor(selectedRows.map(target))}
            className="h-9 rounded-[10px] border-2 border-white bg-yellow px-3 text-[13px] font-bold text-sticker-ink"
          >
            Change limit
          </button>
          <button
            type="button"
            aria-label="Clear selection"
            onClick={() => setSelected(new Map())}
            className="flex size-9 items-center justify-center rounded-[10px]"
          >
            <XIcon aria-hidden className="size-4" />
          </button>
        </section>
      )}

      {data.users.length === 0 ? (
        <div className="rounded-[18px] border-2 border-dashed border-line px-5 py-8 text-center text-muted-foreground">
          No users match.{' '}
          <button
            type="button"
            onClick={() => {
              setSearch('')
              set({ q: null, filter: null, page: null })
            }}
            className="font-bold text-foreground underline underline-offset-3"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[18px] border-2 border-border bg-card">
          <table className="w-full min-w-165 text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="w-6 border-b-2 border-border py-3 pr-1.5 pl-4">
                  <SelectBox
                    on={allOnPage}
                    label="Select all on this page"
                    onClick={() => {
                      const next = new Map(selected)
                      for (const u of data.users) {
                        if (allOnPage) next.delete(u.id)
                        else next.set(u.id, u)
                      }
                      setSelected(next)
                    }}
                  />
                </th>
                <th scope="col" className="border-b-2 border-border px-3.5 py-3 font-bold">
                  User
                </th>
                <th scope="col" className="w-47.5 border-b-2 border-border px-3.5 py-3 font-bold">
                  Used today
                </th>
                <th scope="col" className="border-b-2 border-border px-3.5 py-3 font-bold">
                  Daily limit
                </th>
                <th
                  scope="col"
                  className="border-b-2 border-border py-3 pr-4 pl-3.5 text-right font-bold"
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr
                  key={u.id}
                  className={cn('border-t border-line', selected.has(u.id) && 'bg-muted')}
                >
                  <td className="py-2.5 pr-1.5 pl-4">
                    <SelectBox
                      on={selected.has(u.id)}
                      label={`Select ${u.name}`}
                      onClick={() => toggle(u)}
                    />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <Link href={`/admin/users?user=${u.id}`} className="flex items-center gap-2.5">
                      <Avatar id={u.id} name={u.name} />
                      <span className="flex flex-col leading-tight">
                        <strong>{u.name}</strong>
                        <span className="text-[13px] text-muted-foreground">{u.email}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-3.5 py-2.5">
                    <UsageMeter used={u.used} limit={u.limit} />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span className="flex flex-col leading-tight">
                      <strong>{u.limit.toLocaleString()} a day</strong>
                      <span
                        className={cn(
                          'text-xs font-semibold',
                          u.customLimit === null ? 'text-muted-foreground' : 'text-accent-ink',
                        )}
                      >
                        {limitNote(u)}
                      </span>
                    </span>
                  </td>
                  <td className="py-2.5 pr-4 pl-3.5">
                    <span className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={u.used === 0 || busy}
                        aria-label={`Reset today’s usage for ${u.name}`}
                        onClick={() => void reset([u.id], `Reset ${u.name}’s usage for today`)}
                      >
                        Reset
                      </Button>
                      <Button
                        size="sm"
                        aria-label={`Change daily limit for ${u.name}`}
                        onClick={() => setLimitFor([target(u)])}
                      >
                        Change limit
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pager
        page={data.page}
        pages={data.pages}
        matching={data.matching}
        pageSize={20}
        onPage={(p) => set({ page: p })}
      />

      <section className="flex flex-col gap-1 rounded-[20px] border-2 border-border bg-card p-5">
        <div className="mb-1.5 flex items-baseline justify-between gap-2.5">
          <h2 className="font-display text-[17px] font-bold tracking-tight">Recent changes</h2>
          <Link href="/admin/audit" className="text-sm font-bold text-accent-ink">
            Full audit log →
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No admin changes yet.</p>
        ) : (
          <ul>
            {recent.map((e) => {
              const d = describeAudit(e)
              return (
                <li
                  key={e.id}
                  className="flex items-baseline gap-3 border-t-2 border-line py-2.5 text-sm"
                >
                  <span className="size-2 shrink-0 -translate-y-px rounded-full bg-line" />
                  <span className="flex-1">
                    <strong>{d.actor}</strong> {d.text}
                  </span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {now ? timeAgo(e.createdAt, now) : ''}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {limitFor && (
        <LimitDialog
          targets={limitFor}
          defaultLimit={data.defaultLimit}
          onClose={(saved) => {
            setLimitFor(null)
            if (saved) setSelected(new Map())
          }}
        />
      )}
    </>
  )
}
