'use client'

import { SearchIcon } from 'lucide-react'
import { timeAgo } from '@/components/library/link-display'
import { Button } from '@/components/ui/button'
import type { AdminUserRow, listUsers, UserFilter, UserSort } from '@/lib/admin/queries'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { useQueryState, useSearchParam } from './use-query-state'
import { Avatar, StatusBadge, UsageMeter } from './user-bits'
import { UserDrawer } from './user-drawer'

type Data = Awaited<ReturnType<typeof listUsers>>

const FILTERS: { key: UserFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'today', label: 'Active today' },
  { key: 'hit', label: 'Hit limit' },
  { key: 'idle', label: 'Inactive 7d+' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'closed', label: 'Closed' },
]

const SORTS: { key: UserSort; label: string }[] = [
  { key: 'ai', label: 'Most AI use today' },
  { key: 'links', label: 'Most links' },
  { key: 'new', label: 'Newest' },
  { key: 'name', label: 'Name A–Z' },
]

export function FilterChips<K extends string>({
  label,
  options,
  current,
  counts,
  onPick,
}: {
  label: string
  options: { key: K; label: string }[]
  current: K
  counts: Record<K, number>
  onPick: (key: K) => void
}) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      className="flex max-w-full gap-2 overflow-x-auto p-0.5 pb-1"
    >
      {options.map((f) => (
        <button
          key={f.key}
          type="button"
          aria-pressed={current === f.key}
          onClick={() => onPick(f.key)}
          className={cn(
            'flex h-9 shrink-0 items-center gap-1.5 rounded-full border-2 border-border pr-2.5 pl-3 text-[13px] font-bold',
            current === f.key ? 'bg-foreground text-background' : 'bg-card hover:bg-muted',
          )}
        >
          {f.label}
          <span
            className={cn(
              'rounded-full px-1.5 text-xs text-foreground',
              current === f.key ? 'bg-background' : 'bg-muted',
            )}
          >
            {counts[f.key].toLocaleString()}
          </span>
        </button>
      ))}
    </div>
  )
}

export function SearchField({
  id,
  label,
  value,
  onChange,
  placeholder = 'Search name or email',
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div className="min-w-55 flex-[0_1_340px]">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="flex h-11 items-center gap-2.5 rounded-xl border-2 border-border bg-card px-3">
        <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
        <input
          id={id}
          type="search"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-full min-w-0 flex-1 bg-transparent outline-none"
        />
      </div>
    </div>
  )
}

export function Pager({
  page,
  pages,
  matching,
  pageSize,
  onPage,
}: {
  page: number
  pages: number
  matching: number
  pageSize: number
  onPage: (p: number) => void
}) {
  if (pages <= 1) return null
  const from = page * pageSize + 1
  const to = Math.min(matching, (page + 1) * pageSize)
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">
        {from}–{to} of {matching.toLocaleString()}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
          ← Prev
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages - 1}
          onClick={() => onPage(page + 1)}
        >
          Next →
        </Button>
      </div>
    </nav>
  )
}

export function UsersView({
  data,
  q,
  filter,
  sort,
  selected,
  adminId,
  defaultLimit,
}: {
  data: Data
  q: string
  filter: UserFilter
  sort: UserSort
  selected: AdminUserRow | null
  adminId: string
  defaultLimit: number
}) {
  const { set } = useQueryState()
  const now = useNow()
  const [search, setSearch] = useSearchParam(q, (v) => set({ q: v, page: null }))
  const open = (u: AdminUserRow) => set({ user: u.id }, { push: true })
  const last = (u: AdminUserRow) =>
    u.lastActiveAt && now ? timeAgo(u.lastActiveAt, now) : u.lastActiveAt ? '' : 'Never'

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <FilterChips
          label="Filter users"
          options={FILTERS}
          current={filter}
          counts={data.counts}
          onPick={(f) => set({ filter: f === 'all' ? null : f, page: null })}
        />
        <span className="flex-1" />
        <label htmlFor="u-sort" className="sr-only">
          Sort users
        </label>
        <select
          id="u-sort"
          value={sort}
          onChange={(e) =>
            set({ sort: e.target.value === 'ai' ? null : e.target.value, page: null })
          }
          className="h-10 rounded-xl border-2 border-border bg-card pr-8 pl-3 text-sm font-bold"
        >
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <SearchField
          id="u-search"
          label="Search users by name or email"
          value={search}
          onChange={setSearch}
        />
      </div>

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
        <>
          {/* Table on tablet and up */}
          <div className="hidden overflow-x-auto rounded-[18px] border-2 border-border bg-card tablet:block">
            <table className="w-full min-w-160 text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  {['User', 'Joined', 'Links', 'AI today', 'Last active', 'Status'].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        'border-b-2 border-border px-3.5 py-3 font-bold',
                        h === 'Links' && 'text-right',
                        h === 'AI today' && 'w-40',
                      )}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr
                    key={u.id}
                    className={cn('border-t border-line', selected?.id === u.id && 'bg-muted')}
                  >
                    <td className="px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => open(u)}
                        aria-label={`Open ${u.name}`}
                        className="flex items-center gap-2.5 text-left"
                      >
                        <Avatar id={u.id} name={u.name} />
                        <span className="flex flex-col leading-tight">
                          <strong>{u.name}</strong>
                          <span className="text-[13px] text-muted-foreground">{u.email}</span>
                        </span>
                      </button>
                    </td>
                    <td className="px-3.5 py-2.5 text-muted-foreground">
                      {new Date(u.createdAt).toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                      })}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold">
                      {u.links.toLocaleString()}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <UsageMeter used={u.used} limit={u.limit} />
                    </td>
                    <td className="px-3.5 py-2.5 text-muted-foreground">{last(u)}</td>
                    <td className="px-3.5 py-2.5">
                      <StatusBadge u={u} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Cards on phones */}
          <div className="overflow-hidden rounded-[18px] border-2 border-border bg-card tablet:hidden">
            {data.users.map((u, i) => (
              <button
                key={u.id}
                type="button"
                onClick={() => open(u)}
                aria-label={`Open ${u.name}`}
                className={cn(
                  'flex w-full items-center gap-3 px-3.5 py-3 text-left text-sm',
                  i > 0 && 'border-t-2 border-line',
                )}
              >
                <Avatar id={u.id} name={u.name} className="size-9" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="truncate">{u.name}</strong>
                  <span className="text-[13px] text-muted-foreground">
                    {u.links} links · AI {u.used}/{u.limit} · {last(u)}
                  </span>
                </span>
                <StatusBadge u={u} />
              </button>
            ))}
          </div>
        </>
      )}

      <Pager
        page={data.page}
        pages={data.pages}
        matching={data.matching}
        pageSize={20}
        onPage={(p) => set({ page: p })}
      />

      {selected && (
        <UserDrawer
          user={selected}
          adminId={adminId}
          defaultLimit={defaultLimit}
          onClose={() => set({ user: null })}
        />
      )}
    </>
  )
}
