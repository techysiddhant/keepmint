import 'server-only'
import { DEFAULTS } from '@keepmint/core'
import { aiUsageDaily, appSettings, auditLog, importRequests, session, user } from '@keepmint/db'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { getDb } from '../db'

/*
 * Every admin change, each in one transaction with its audit_log row, so a change is never
 * made without being recorded (and audit rows can't be edited or deleted: a trigger
 * refuses). Nothing here deletes user data: suspending only blocks logging in.
 */

export type Actor = { id: string; email: string; role: string }

/** Refused before anything changed; `message` is safe to show to the admin. */
export class AdminRefused extends Error {}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0]

const isOwner = (role: string | null) => (role ?? '').split(',').some((r) => r.trim() === 'owner')

export const LIMIT_DURATIONS = ['always', 'today', 'week'] as const
export type LimitDuration = (typeof LIMIT_DURATIONS)[number]
export const MAX_DAILY_LIMIT = 5000

async function loadTargets(tx: Tx, ids: string[]) {
  const found = await tx
    .select({
      id: user.id,
      email: user.email,
      role: user.role,
      timezone: user.timezone,
      aiEnabled: user.aiEnabled,
      banned: user.banned,
      dailyAiLimit: user.dailyAiLimit,
      dailyAiLimitUntil: user.dailyAiLimitUntil,
      deletedAt: user.deletedAt,
    })
    .from(user)
    .where(inArray(user.id, ids))
    // Lock the rows: two admins changing the same user can't interleave.
    .for('update')
  if (found.length !== new Set(ids).size)
    throw new AdminRefused('Some of those users no longer exist.')
  return found
}

type Target = Awaited<ReturnType<typeof loadTargets>>[number]

/**
 * Owners can only be changed by themselves (and never suspended), closed accounts not at all,
 * and nobody can suspend themselves or turn their own AI off.
 */
function check(actor: Actor, t: Target, kind: 'usage' | 'self-blocked') {
  if (t.deletedAt) throw new AdminRefused(`${t.email} has closed their account.`)
  if (isOwner(t.role) && t.id !== actor.id) {
    throw new AdminRefused('Owner accounts can’t be changed from the admin.')
  }
  if (kind === 'self-blocked' && t.id === actor.id) {
    throw new AdminRefused('You can’t do that to your own account.')
  }
}

async function audit(
  tx: Tx,
  actor: Actor,
  entry: {
    target: string | null
    action: string
    before: Record<string, unknown> | null
    after: Record<string, unknown> | null
    reason: string | null
  },
) {
  await tx.insert(auditLog).values({
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: entry.target,
    action: entry.action,
    before: entry.before,
    after: entry.after,
    reason: entry.reason?.trim().slice(0, 140) || null,
  })
}

/** The user's local "today" as a date, in SQL. */
const localToday = sql`(now() at time zone ${user.timezone})::date`

/** What a change did: `skipped` counts accounts a bulk change left alone (owners, closed). */
export type BulkResult = { changed: number; skipped: number }

/**
 * The targets this change may touch. One person: a refusal is an error the admin sees.
 * Several (bulk, or "Reset everyone at the limit"): accounts that can't be changed are
 * skipped, so one owner in the list doesn't stop everyone else's change.
 */
async function changeable(tx: Tx, actor: Actor, ids: string[]) {
  const targets = await loadTargets(tx, ids)
  if (targets.length === 1) {
    check(actor, targets[0] as Target, 'usage')
    return { targets, skipped: 0 }
  }
  const ok = targets.filter((t) => {
    try {
      check(actor, t, 'usage')
      return true
    } catch {
      return false
    }
  })
  return { targets: ok, skipped: targets.length - ok.length }
}

/** Today's count to 0 for these users, inside the caller's transaction. */
async function resetIn(tx: Tx, actor: Actor, targets: Target[], reason: string | null) {
  let changed = 0
  for (const t of targets) {
    const day = sql`(now() at time zone ${t.timezone})::date`
    const [row] = await tx
      .select({ count: aiUsageDaily.count })
      .from(aiUsageDaily)
      .where(and(eq(aiUsageDaily.userId, t.id), eq(aiUsageDaily.day, day)))
    if (!row?.count) continue
    await tx
      .update(aiUsageDaily)
      .set({ count: 0 })
      .where(and(eq(aiUsageDaily.userId, t.id), eq(aiUsageDaily.day, day)))
    await audit(tx, actor, {
      target: t.id,
      action: 'reset',
      before: { used: row.count },
      after: { used: 0 },
      reason,
    })
    changed++
  }
  return changed
}

/** Reset today's AI sorts to 0 for each user (only those who used any are recorded). */
export async function resetUsage(
  actor: Actor,
  ids: string[],
  reason: string | null,
): Promise<BulkResult> {
  return getDb().transaction(async (tx) => {
    const { targets, skipped } = await changeable(tx, actor, ids)
    return { changed: await resetIn(tx, actor, targets, reason), skipped }
  })
}

/**
 * Change the daily AI limit. `limit: null` puts users back on the beta default. "today"
 * ends at the user's local midnight, "week" at their local midnight 7 days on. "Also reset
 * today" happens in the same transaction, so it's all applied or none of it is.
 */
export async function setLimit(
  actor: Actor,
  ids: string[],
  opts: {
    limit: number | null
    duration: LimitDuration
    reason: string | null
    resetToday: boolean
  },
): Promise<BulkResult> {
  const { limit, duration } = opts
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > MAX_DAILY_LIMIT)) {
    throw new AdminRefused(`Use a whole number from 1 to ${MAX_DAILY_LIMIT}.`)
  }
  const days = duration === 'today' ? 1 : duration === 'week' ? 7 : null
  return getDb().transaction(async (tx) => {
    const { targets, skipped } = await changeable(tx, actor, ids)
    let changed = 0
    for (const t of targets) {
      // Already exactly this (e.g. back to default when on it): nothing to change or record.
      const same =
        t.dailyAiLimit === limit && (limit === null || (days === null && !t.dailyAiLimitUntil))
      if (same) continue
      changed++
      const [updated] = await tx
        .update(user)
        .set({
          dailyAiLimit: limit,
          dailyAiLimitUntil:
            limit === null || days === null
              ? null
              : sql`((${localToday} + ${days}::int)::timestamp at time zone ${user.timezone})`,
          updatedAt: new Date(),
        })
        .where(eq(user.id, t.id))
        .returning({ until: user.dailyAiLimitUntil })
      await audit(tx, actor, {
        target: t.id,
        action: 'limit',
        before: { limit: t.dailyAiLimit, until: t.dailyAiLimitUntil?.toISOString() ?? null },
        after: {
          limit,
          until: updated?.until?.toISOString() ?? null,
          duration,
          // The "through" date shown later is in their time zone, not the admin's.
          timezone: t.timezone,
        },
        reason: opts.reason,
      })
    }
    if (opts.resetToday) await resetIn(tx, actor, targets, opts.reason)
    return { changed, skipped }
  })
}

/** AI on or off for one person: off saves their links as `no_ai`. */
export async function setAiEnabled(
  actor: Actor,
  id: string,
  enabled: boolean,
  reason: string | null,
) {
  return getDb().transaction(async (tx) => {
    const [t] = await loadTargets(tx, [id])
    if (!t) return
    check(actor, t, enabled ? 'usage' : 'self-blocked')
    if (t.aiEnabled === enabled) return
    await tx.update(user).set({ aiEnabled: enabled, updatedAt: new Date() }).where(eq(user.id, id))
    await audit(tx, actor, {
      target: id,
      action: enabled ? 'ai_on' : 'ai_off',
      before: { aiEnabled: t.aiEnabled },
      after: { aiEnabled: enabled },
      reason,
    })
  })
}

/**
 * Suspend (can't log in; signed out everywhere) or reactivate. Uses Better Auth's `banned`
 * flag, which its admin plugin checks on every sign-in. Their data stays as it is.
 */
export async function setSuspended(
  actor: Actor,
  id: string,
  suspended: boolean,
  reason: string | null,
) {
  return getDb().transaction(async (tx) => {
    const [t] = await loadTargets(tx, [id])
    if (!t) return
    check(actor, t, 'self-blocked')
    if (t.banned === suspended) return
    await tx
      .update(user)
      .set({
        banned: suspended,
        banReason: suspended ? reason?.trim().slice(0, 140) || 'Suspended by an admin' : null,
        banExpires: null,
        updatedAt: new Date(),
      })
      .where(eq(user.id, id))
    // Sessions are login tokens, not user data: ending them signs the user out now.
    if (suspended) await tx.delete(session).where(eq(session.userId, id))
    await audit(tx, actor, {
      target: id,
      action: suspended ? 'suspend' : 'reactivate',
      before: { suspended: t.banned },
      after: { suspended },
      reason,
    })
  })
}

export const MAX_IMPORT_AI_SORTS = 5000

/**
 * Answer an import request. Approving unlocks importing with `aiSorts` one-time AI sorts
 * for imports (any unused from before are replaced, not added to); denying keeps it locked, with an
 * optional note for the email. Returns who to email; the email goes after the commit.
 */
export async function decideImport(
  actor: Actor,
  requestId: string,
  decision: { approve: true; aiSorts: number } | { approve: false; note: string | null },
) {
  if (
    decision.approve &&
    (!Number.isInteger(decision.aiSorts) ||
      decision.aiSorts < 1 ||
      decision.aiSorts > MAX_IMPORT_AI_SORTS)
  ) {
    throw new AdminRefused(`Use a whole number from 1 to ${MAX_IMPORT_AI_SORTS.toLocaleString()}.`)
  }
  return getDb().transaction(async (tx) => {
    const [req] = await tx
      .select()
      .from(importRequests)
      .where(eq(importRequests.id, requestId))
      .for('update')
    if (!req) throw new AdminRefused('That request no longer exists.')
    if (req.status !== 'pending') throw new AdminRefused('That request was already answered.')
    const [t] = await loadTargets(tx, [req.userId])
    if (!t) throw new AdminRefused('That user no longer exists.')
    check(actor, t, 'usage')
    const [before] = await tx
      .select({
        name: user.name,
        access: user.importAccess,
        allowance: user.importAiAllowance,
        used: user.importAiUsed,
      })
      .from(user)
      .where(eq(user.id, t.id))
    const note = decision.approve ? null : decision.note?.trim().slice(0, 300) || null
    await tx
      .update(importRequests)
      .set({
        status: decision.approve ? 'approved' : 'denied',
        decidedBy: actor.id,
        decidedAt: new Date(),
        aiAllowance: decision.approve ? decision.aiSorts : null,
        adminNote: note,
      })
      .where(eq(importRequests.id, requestId))
    await tx
      .update(user)
      .set(
        decision.approve
          ? {
              importAccess: 'approved',
              importAiAllowance: sql`${user.importAiUsed} + ${decision.aiSorts}`,
              updatedAt: new Date(),
            }
          : { importAccess: 'denied', updatedAt: new Date() },
      )
      .where(eq(user.id, t.id))
    const aiLeft = Math.max(0, (before?.allowance ?? 0) - (before?.used ?? 0))
    await audit(tx, actor, {
      target: t.id,
      action: decision.approve ? 'import_approve' : 'import_deny',
      before: { access: before?.access ?? 'none', aiLeft },
      after: decision.approve
        ? { access: 'approved', aiLeft: decision.aiSorts }
        : { access: 'denied' },
      reason: note,
    })
    return { email: t.email, name: before?.name ?? '' }
  })
}

/** The kill switch: AI off (or back on) for everyone. Links keep saving either way. */
export async function setKillSwitch(actor: Actor, on: boolean, reason: string | null) {
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, 'ai_kill_switch'))
      .for('update')
    const was = row?.value === true
    if (was === on) return
    await tx
      .insert(appSettings)
      .values({ key: 'ai_kill_switch', value: on, updatedBy: actor.id })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: on, updatedBy: actor.id, updatedAt: new Date() },
      })
    await audit(tx, actor, {
      target: null,
      action: on ? 'kill_switch_on' : 'kill_switch_off',
      before: { killSwitch: was },
      after: { killSwitch: on },
      reason,
    })
  })
}

// ── Sign-up limit and waitlist ──────────────────────────────────────────────────────

export const MAX_SIGNUP_LIMIT = 10_000

/**
 * Lets waiting accounts in (each audited). Accounts already approved or closed are skipped.
 * Returns who to email; the emails go out after the commit.
 */
export async function approveSignups(actor: Actor, ids: string[]) {
  return getDb().transaction(async (tx) => {
    const found = await tx
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        status: user.approvalStatus,
        deletedAt: user.deletedAt,
      })
      .from(user)
      .where(inArray(user.id, ids))
      .for('update')
    const approved: { id: string; name: string; email: string }[] = []
    for (const u of found) {
      if (u.status !== 'waiting' || u.deletedAt) continue
      await tx
        .update(user)
        .set({ approvalStatus: 'approved', approvedAt: new Date(), approvedBy: actor.id })
        .where(eq(user.id, u.id))
      await audit(tx, actor, {
        target: u.id,
        action: 'signup_approve',
        before: { status: 'waiting' },
        after: { status: 'approved' },
        reason: null,
      })
      approved.push({ id: u.id, name: u.name, email: u.email })
    }
    return { approved, skipped: ids.length - approved.length }
  })
}

/** Records that the "You're in" email reached Resend for these addresses. */
export async function markApprovalEmailed(emails: string[]) {
  if (!emails.length) return
  await getDb()
    .update(user)
    .set({ approvalEmailedAt: new Date() })
    .where(inArray(user.email, emails))
}

/** Approved accounts whose "You're in" email hasn't gone out yet (to send it again). */
export async function unemailedApprovals(ids: string[]) {
  return getDb()
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(
      and(
        inArray(user.id, ids),
        eq(user.approvalStatus, 'approved'),
        isNull(user.approvalEmailedAt),
        isNull(user.deletedAt),
      ),
    )
}

/** How many accounts get in without approval (admins don't count). */
export async function setSignupLimit(actor: Actor, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SIGNUP_LIMIT) {
    throw new AdminRefused(`Use a whole number from 1 to ${MAX_SIGNUP_LIMIT.toLocaleString()}.`)
  }
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, 'signup_limit'))
      .for('update')
    const was =
      Number.isFinite(Number(row?.value)) && row ? Number(row.value) : DEFAULTS.signupLimit
    if (was === limit) return
    await tx
      .insert(appSettings)
      .values({ key: 'signup_limit', value: limit, updatedBy: actor.id })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: limit, updatedBy: actor.id, updatedAt: new Date() },
      })
    await audit(tx, actor, {
      target: null,
      action: 'signup_limit',
      before: { limit: was },
      after: { limit },
      reason: null,
    })
  })
}
