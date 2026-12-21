import 'server-only'
import { getAppSettings, signupPlacesUsed } from '@keepmint/db'
import { type SQL, sql } from 'drizzle-orm'
import { getDb } from '../db'

/*
 * Read-only queries behind the admin screens. Per-user rollups are plain SQL: "today" is
 * each user's own local day (their saved time zone), as everywhere else in Keepmint.
 */

/** A user's daily limit right now: their custom one if it hasn't expired, else the default. */
const effectiveLimit = (defaultLimit: number) => sql`case
  when u.daily_ai_limit is not null and (u.daily_ai_limit_until is null or u.daily_ai_limit_until > now())
  then u.daily_ai_limit else ${defaultLimit} end`

export type AdminUserRow = {
  id: string
  name: string
  email: string
  role: string
  createdAt: string
  lastActiveAt: string | null
  links: number
  collections: number
  used: number
  limit: number
  /** Set when an admin gave a custom limit (it may have an end). */
  customLimit: number | null
  customUntil: string | null
  aiEnabled: boolean
  banned: boolean
  banReason: string | null
  closed: boolean
  /** Signed up past the limit and not approved yet (can't log in). */
  waiting: boolean
  /** Active since midnight in the admin's time zone. */
  activeToday: boolean
  /** The user's own time zone (their "today", and when a dated custom limit ends). */
  timezone: string
}

/** The timestamp columns these queries return (only these are converted, never user text). */
const TIMESTAMP_KEYS = new Set([
  'createdAt',
  'lastActiveAt',
  'customUntil',
  'requestedAt',
  'decidedAt',
  'approvedAt',
])

/** A timestamp from a raw query (a Date or Postgres' text form) as ISO 8601 in UTC. */
function toIso(v: unknown) {
  if (v instanceof Date) return v.toISOString()
  if (typeof v !== 'string') return v
  const d = new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
  return Number.isNaN(d.getTime()) ? v : d.toISOString()
}

/** Raw rows, with the timestamp columns as ISO strings in UTC (safe to parse in any browser). */
async function rows<T>(query: SQL): Promise<T[]> {
  const res = await getDb().execute(query)
  return res.rows.map((r) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [k, TIMESTAMP_KEYS.has(k) ? toIso(v) : v]),
    ),
  ) as T[]
}

/** Midnight today in `tz`, as a timestamptz. */
const startOfToday = (tz: string) =>
  sql`((now() at time zone ${tz})::date)::timestamp at time zone ${tz}`

/**
 * Users with the numbers the admin screens show: link and collection counts aggregated
 * once (not per user), today's usage on each person's own date. `id` limits it to one.
 */
async function adminUsers(adminTz: string, id?: string): Promise<AdminUserRow[]> {
  const settings = await getAppSettings(getDb())
  const only = (col: SQL) => (id ? sql`and ${col} = ${id}` : sql``)
  return rows<AdminUserRow>(sql`
    with lc as (
      select user_id, count(*)::int as n from links
      where deleted_at is null ${only(sql`user_id`)} group by user_id
    ), cc as (
      select user_id, count(*)::int as n from collections
      where deleted_at is null ${only(sql`user_id`)} group by user_id
    )
    select u.id, u.name, u.email, u.role, u.timezone,
      u.created_at as "createdAt", u.last_active_at as "lastActiveAt",
      coalesce(lc.n, 0) as links, coalesce(cc.n, 0) as collections,
      coalesce(d.count, 0)::int as used,
      (${effectiveLimit(settings.defaultDailyAiLimit)})::int as "limit",
      case when u.daily_ai_limit is not null and (u.daily_ai_limit_until is null or u.daily_ai_limit_until > now())
        then u.daily_ai_limit end as "customLimit",
      case when u.daily_ai_limit is not null and u.daily_ai_limit_until > now()
        then u.daily_ai_limit_until end as "customUntil",
      u.ai_enabled as "aiEnabled", u.banned, u.ban_reason as "banReason",
      (u.deleted_at is not null) as closed,
      (u.approval_status = 'waiting') as waiting,
      coalesce(u.last_active_at >= ${startOfToday(adminTz)}, false) as "activeToday"
    from "user" u
    left join lc on lc.user_id = u.id
    left join cc on cc.user_id = u.id
    left join ai_usage_daily d on d.user_id = u.id and d.day = (now() at time zone u.timezone)::date
    where true ${only(sql`u.id`)}`)
}

const DAY_MS = 24 * 60 * 60 * 1000
const isOwner = (role: string) => role.split(',').some((r) => r.trim() === 'owner')

// ── Users ─────────────────────────────────────────────────────────────────

export const USER_FILTERS = [
  'all',
  'today',
  'hit',
  'idle',
  'waiting',
  'suspended',
  'closed',
] as const
export type UserFilter = (typeof USER_FILTERS)[number]
export const USER_SORTS = ['ai', 'links', 'new', 'name'] as const
export type UserSort = (typeof USER_SORTS)[number]
export const PAGE_SIZE = 20

function userFilter(f: UserFilter, now: number) {
  return (u: AdminUserRow) => {
    switch (f) {
      case 'today':
        return !u.closed && !u.banned && u.activeToday
      case 'hit':
        return !u.closed && u.limit > 0 && u.used >= u.limit
      case 'idle':
        return !u.closed && (!u.lastActiveAt || now - Date.parse(u.lastActiveAt) >= 7 * DAY_MS)
      case 'waiting':
        return u.waiting && !u.closed
      case 'suspended':
        return u.banned && !u.closed
      case 'closed':
        return u.closed
      default:
        return true
    }
  }
}

const matches = (q: string) => {
  const s = q.trim().toLowerCase()
  return (u: AdminUserRow) => !s || `${u.name} ${u.email}`.toLowerCase().includes(s)
}

export async function listUsers(opts: {
  q: string
  filter: UserFilter
  sort: UserSort
  page: number
  adminTz: string
}) {
  const now = Date.now()
  const all = await adminUsers(opts.adminTz)
  const searched = all.filter(matches(opts.q))
  const counts = Object.fromEntries(
    USER_FILTERS.map((f) => [f, searched.filter(userFilter(f, now)).length]),
  ) as Record<UserFilter, number>
  const list = searched.filter(userFilter(opts.filter, now)).sort((a, b) => {
    switch (opts.sort) {
      case 'links':
        return b.links - a.links
      case 'new':
        return b.createdAt.localeCompare(a.createdAt)
      case 'name':
        return a.name.localeCompare(b.name)
      default:
        return b.used - a.used || b.links - a.links
    }
  })
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const page = Math.min(Math.max(0, opts.page), pages - 1)
  return {
    // People who are in (open accounts, not on the waitlist), and those waiting.
    total: all.filter((u) => !u.closed && !u.waiting).length,
    waiting: all.filter((u) => !u.closed && u.waiting).length,
    counts,
    matching: list.length,
    page,
    pages,
    users: list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
  }
}

export async function getUser(id: string, adminTz: string) {
  return (await adminUsers(adminTz, id))[0] ?? null
}

// ── AI usage ──────────────────────────────────────────────────────────────

export const USAGE_FILTERS = ['all', 'hit', 'near', 'custom'] as const
export type UsageFilter = (typeof USAGE_FILTERS)[number]

const usageFilter = (f: UsageFilter) => (u: AdminUserRow) => {
  switch (f) {
    case 'hit':
      return u.limit > 0 && u.used >= u.limit
    case 'near':
      return u.used < u.limit && u.used >= u.limit * 0.8
    case 'custom':
      return u.customLimit !== null
    default:
      return true
  }
}

export async function listUsage(opts: {
  q: string
  filter: UsageFilter
  page: number
  adminTz: string
  /** The admin looking: other people's owner accounts can't be reset by them. */
  viewerId: string
}) {
  const settings = await getAppSettings(getDb())
  const live = (await adminUsers(opts.adminTz)).filter((u) => !u.closed)
  const searched = live.filter(matches(opts.q))
  const counts = Object.fromEntries(
    USAGE_FILTERS.map((f) => [f, searched.filter(usageFilter(f)).length]),
  ) as Record<UsageFilter, number>
  const ratio = (u: AdminUserRow) => (u.limit > 0 ? u.used / u.limit : 0)
  const list = searched
    .filter(usageFilter(opts.filter))
    .sort((a, b) => ratio(b) - ratio(a) || b.used - a.used)
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const page = Math.min(Math.max(0, opts.page), pages - 1)
  const hit = live.filter(usageFilter('hit'))
  return {
    defaultLimit: settings.defaultDailyAiLimit,
    summary: {
      used: live.reduce((n, u) => n + u.used, 0),
      capacity: live.reduce((n, u) => n + (u.aiEnabled && !u.banned ? u.limit : 0), 0),
      atLimit: hit.length,
      near: live.filter(usageFilter('near')).length,
      custom: live.filter(usageFilter('custom')).length,
    },
    // What "Reset everyone at the limit" can actually reset (not other people's owner accounts).
    atLimitIds: hit.filter((u) => !isOwner(u.role) || u.id === opts.viewerId).map((u) => u.id),
    counts,
    matching: list.length,
    page,
    pages,
    users: list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
  }
}

// ── Overview ──────────────────────────────────────────────────────────────

export type OverviewRange = 7 | 30

/**
 * Local date in `tz` for `daysAgo` calendar days back, as YYYY-MM-DD. Today's date is read
 * in `tz`, then stepped back as a date (UTC maths on the date string), so a 23- or 25-hour
 * daylight-saving day can't skip or repeat a date.
 */
function dayIn(tz: string, daysAgo: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const d = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}

/** Midnight at the start of local date `day` in `tz`, as a timestamptz. */
const midnightOf = (day: string, tz: string) => sql`((${day}::date)::timestamp at time zone ${tz})`

export async function getOverview(range: OverviewRange, adminTz: string) {
  const db = getDb()
  const settings = await getAppSettings(db)
  const users = (await adminUsers(adminTz)).filter((u) => !u.closed)
  const now = Date.now()
  const today = dayIn(adminTz, 0)
  const since = dayIn(adminTz, range - 1)
  // "Today" for site-wide totals is the admin's own day.
  const todayStart = sql`((now() at time zone ${adminTz})::date)::timestamp at time zone ${adminTz}`

  const [perDay, [saves], failures, mix, [spend], [speed]] = await Promise.all([
    // AI sorts that happened (the call log, which nothing changes), by the admin's local
    // date. Not the daily counters: an admin reset sets those back to 0.
    rows<{ day: string; n: number }>(sql`
      select to_char((created_at at time zone ${adminTz})::date, 'YYYY-MM-DD') as day,
        count(*)::int as n
      from ai_calls
      where kind = 'sort' and status = 'ok' and created_at >= ${midnightOf(since, adminTz)}
      group by 1`),
    rows<{ today: number; failed: number }>(sql`
      select count(*)::int as today,
        count(*) filter (where status = 'failed')::int as failed
      from links where created_at >= ${todayStart}`),
    rows<{ reason: string; n: number }>(sql`
      select coalesce(fail_reason, 'Other') as reason, count(*)::int as n from links
      where status = 'failed' and created_at >= ${todayStart}
      group by 1 order by 2 desc limit 3`),
    rows<{ type: string; n: number }>(sql`
      select type::text as type, count(*)::int as n from links
      where created_at >= ${midnightOf(since, adminTz)} and deleted_at is null
      group by type order by 2 desc`),
    // The spend ceiling counts the UTC day (the same window the worker checks).
    rows<{ usd: string }>(sql`
      select coalesce(sum(cost_usd), 0)::text as usd from ai_calls
      where created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'`),
    rows<{ ms: number | null }>(sql`
      select (avg(extract(epoch from processed_at - created_at)) * 1000)::int as ms from links
      where processed_at >= ${todayStart} and status in ('done', 'needs_review')`),
  ])

  const byDay = new Map(perDay.map((r) => [r.day, r.n]))
  const days = Array.from({ length: range }, (_, i) => {
    const day = dayIn(adminTz, range - 1 - i)
    return { day, n: byDay.get(day) ?? 0 }
  })

  // How close people get to their own limit today, in five bands plus "at the limit".
  const bands = [
    { label: 'None', n: 0 },
    { label: '1–25%', n: 0 },
    { label: '26–50%', n: 0 },
    { label: '51–75%', n: 0 },
    { label: '76–99%', n: 0 },
    { label: 'At limit', n: 0 },
  ]
  for (const u of users) {
    const r = u.limit > 0 ? u.used / u.limit : 0
    const i = u.used === 0 ? 0 : r >= 1 ? 5 : r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4
    ;(bands[i] as { n: number }).n++
  }

  // Links waiting to be read (imports not counted: they wait their turn on purpose), and
  // links that have been waiting or reading for 10+ minutes (the daily sweep re-queues them).
  let queue: { waiting: number; running: number; failed: number } | null = null
  try {
    const [q] = await rows<{ waiting: number; running: number; stuck: number }>(sql`
      select
        (count(*) filter (where status = 'queued' and source <> 'import'))::int as waiting,
        (count(*) filter (where status = 'processing' and not exists (
          select 1 from import_batch_items i where i.link_id = links.id and i.done_at is null
        )))::int as running,
        (count(*) filter (where source <> 'import'
          and updated_at < now() - interval '10 minutes'))::int as stuck
      from links
      where deleted_at is null and status in ('queued', 'processing')`)
    if (q) queue = { waiting: q.waiting, running: q.running, failed: q.stuck }
  } catch {
    queue = null
  }

  const aiToday = byDay.get(today) ?? 0
  const hit = users.filter((u) => u.limit > 0 && u.used >= u.limit).length
  return {
    today,
    range,
    defaultLimit: settings.defaultDailyAiLimit,
    killSwitch: settings.aiKillSwitch,
    kpis: {
      users: users.length,
      newThisWeek: users.filter((u) => now - Date.parse(u.createdAt) < 7 * DAY_MS).length,
      activeToday: users.filter((u) => u.activeToday).length,
      savesToday: saves?.today ?? 0,
      aiToday,
      hitLimit: hit,
      failedToday: saves?.failed ?? 0,
    },
    days,
    bands,
    health: {
      queue,
      avgMs: speed?.ms ?? null,
      failures,
      spendUsd: Number(spend?.usd ?? 0),
      ceilingUsd: settings.dailySpendCeilingUsd,
    },
    mix,
    newest: [...users]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt })),
  }
}

// ── Audit log ─────────────────────────────────────────────────────────────

export const AUDIT_CATEGORIES = [
  'all',
  'limit',
  'reset',
  'ai',
  'status',
  'import',
  'signup',
  'system',
] as const
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]

const CATEGORY_ACTIONS: Record<Exclude<AuditCategory, 'all'>, string[]> = {
  limit: ['limit'],
  reset: ['reset'],
  ai: ['ai_off', 'ai_on'],
  status: ['suspend', 'reactivate'],
  import: ['import_approve', 'import_deny'],
  signup: ['signup_approve', 'signup_limit'],
  system: ['kill_switch_on', 'kill_switch_off'],
}

export type AuditRow = {
  id: number
  createdAt: string
  actorEmail: string
  actorName: string | null
  actorRole: string | null
  action: string
  targetEmail: string | null
  targetName: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
}

export async function listAudit(opts: {
  category: AuditCategory
  actor: string
  days: number | null
  q: string
  /** Most rows to return; null for every matching row (the CSV export). */
  limit?: number | null
}) {
  // The filters other than the category; counts per category use these.
  const base: SQL[] = [sql`true`]
  if (opts.actor !== 'all') base.push(sql`a.actor_email = ${opts.actor}`)
  if (opts.days !== null) {
    base.push(sql`a.created_at >= now() - make_interval(days => ${opts.days})`)
  }
  const q = opts.q.trim()
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    const id = /^#?\d{1,15}$/.test(q) ? Number(q.replace('#', '')) : null
    base.push(sql`(t.email ilike ${like} or t.name ilike ${like} or a.reason ilike ${like}
      or a.actor_email ilike ${like}${id !== null ? sql` or a.id = ${id}` : sql``})`)
  }
  const where = [...base]
  if (opts.category !== 'all') {
    const actions = CATEGORY_ACTIONS[opts.category].map((a) => sql`${a}`)
    where.push(sql`a.action in (${sql.join(actions, sql`, `)})`)
  }
  const limit = opts.limit === undefined ? 300 : opts.limit
  const from = sql`from audit_log a
      left join "user" t on t.id = a.target_user_id
      left join "user" actor on actor.id = a.actor_id`
  const [list, byAction, actors] = await Promise.all([
    rows<AuditRow>(sql`
      select a.id::int as id, a.created_at as "createdAt", a.actor_email as "actorEmail",
        actor.name as "actorName", actor.role as "actorRole", a.action,
        t.email as "targetEmail", t.name as "targetName", a.before, a.after, a.reason
      ${from}
      where ${sql.join(where, sql` and `)}
      order by a.created_at desc, a.id desc
      ${limit === null ? sql`` : sql`limit ${limit}`}`),
    rows<{ action: string; n: number }>(sql`
      select a.action, count(*)::int as n ${from}
      where ${sql.join(base, sql` and `)} group by a.action`),
    rows<{ email: string }>(sql`select distinct actor_email as email from audit_log order by 1`),
  ])
  const counts = { all: 0 } as Record<AuditCategory, number>
  for (const [cat, actions] of Object.entries(CATEGORY_ACTIONS)) {
    counts[cat as AuditCategory] = byAction
      .filter((r) => actions.includes(r.action))
      .reduce((n, r) => n + r.n, 0)
  }
  counts.all = byAction.reduce((n, r) => n + r.n, 0)
  return { list, counts, actors: actors.map((a) => a.email) }
}

/** Everyone "Reset everyone at the limit" should reset (worked out on the server, any number). */
export async function atLimitUserIds(adminTz: string, viewerId: string) {
  return (await adminUsers(adminTz))
    .filter((u) => !u.closed && u.limit > 0 && u.used >= u.limit)
    .filter((u) => !isOwner(u.role) || u.id === viewerId)
    .map((u) => u.id)
}

export type ImportRequestRow = {
  id: string
  status: 'pending' | 'approved' | 'denied'
  message: string | null
  requestedAt: string
  decidedAt: string | null
  aiAllowance: number | null
  adminNote: string | null
  decidedBy: string | null
  userId: string
  name: string
  email: string
  closed: boolean
  links: number
  aiLeft: number
}

/** Import requests: pending ones first (oldest first, so nobody waits), then the latest answers. */
export async function listImportRequests() {
  return rows<ImportRequestRow>(sql`
    select r.id, r.status, r.message, r.requested_at as "requestedAt", r.decided_at as "decidedAt",
      r.ai_allowance as "aiAllowance", r.admin_note as "adminNote",
      d.name as "decidedBy",
      u.id as "userId", u.name, u.email, (u.deleted_at is not null) as closed,
      greatest(0, u.import_ai_allowance - u.import_ai_used)::int as "aiLeft",
      (select count(*)::int from links l where l.user_id = u.id and l.deleted_at is null) as links
    from import_requests r
    join "user" u on u.id = r.user_id
    left join "user" d on d.id = r.decided_by
    order by (r.status = 'pending' and u.deleted_at is null) desc,
      case when r.status = 'pending' and u.deleted_at is null then r.requested_at end asc,
      coalesce(r.decided_at, r.requested_at) desc
    limit 200`)
}

/**
 * Pending import requests, for the sidebar badge. A closed account's request can't be
 * answered, so it doesn't count as waiting.
 */
export async function pendingImportCount() {
  const [row] = await rows<{ n: number }>(
    sql`select count(*)::int as n from import_requests r join "user" u on u.id = r.user_id
      where r.status = 'pending' and u.deleted_at is null`,
  )
  return row?.n ?? 0
}

/** Approved by an admin, but the "You're in" email never went out. */
export type UnemailedRow = { id: string; name: string; email: string; approvedAt: string }

export type WaitingRow = {
  id: string
  name: string
  email: string
  createdAt: string
  emailVerified: boolean
}

/** The sign-up limit, places used, and everyone waiting for approval (oldest first). */
export async function signupOverview() {
  const db = getDb()
  const [settings, used, waiting, unemailed] = await Promise.all([
    getAppSettings(db),
    signupPlacesUsed(db),
    rows<WaitingRow>(sql`
      select u.id, u.name, u.email, u.created_at as "createdAt", u.email_verified as "emailVerified"
      from "user" u
      where u.approval_status = 'waiting' and u.deleted_at is null
      order by u.created_at
      limit 1000`),
    rows<UnemailedRow>(sql`
      select u.id, u.name, u.email, u.approved_at as "approvedAt"
      from "user" u
      where u.approval_status = 'approved' and u.approved_by is not null
        and u.approval_emailed_at is null and u.deleted_at is null
      order by u.approved_at
      limit 100`),
  ])
  return { limit: settings.signupLimit, used, waiting, unemailed }
}

/** Accounts waiting for approval, for the sidebar badge. */
export async function waitingSignupCount() {
  const [row] = await rows<{ n: number }>(
    sql`select count(*)::int as n from "user" where approval_status = 'waiting' and deleted_at is null`,
  )
  return row?.n ?? 0
}
