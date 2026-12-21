import 'server-only'
import { getAppSettings, session, signupPlacesUsed, user } from '@keepmint/db'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { getDb } from './db'

/**
 * Closes an account without deleting anything: stamps user.deleted_at and signs the user
 * out everywhere. Their links, collections, consent records and audit history stay in the
 * database. Used by Settings → Delete account (Phase 5) and the admin (Phase 6).
 */
export async function softDeleteUser(userId: string) {
  const db = getDb()
  return db.transaction(async (tx) => {
    const [closed] = await tx
      .update(user)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(user.id, userId), isNull(user.deletedAt)))
      .returning({ id: user.id })
    // Sessions are login tokens, not user data, so removing them is safe.
    await tx.delete(session).where(eq(session.userId, userId))
    return Boolean(closed)
  })
}

/**
 * Reopens a soft-deleted account (admin only, or on the user's request). If every sign-up
 * place is taken, it comes back on the waitlist instead of going past the limit (an admin
 * approves it from Admin → Sign-ups). Returns whether it was reopened and if it's waiting.
 */
export async function restoreUser(userId: string) {
  const db = getDb()
  const [target] = await db
    .select({ role: user.role, status: user.approvalStatus, deletedAt: user.deletedAt })
    .from(user)
    .where(eq(user.id, userId))
  if (!target?.deletedAt) return { restored: false, waiting: false }
  const [{ signupLimit }, used] = await Promise.all([getAppSettings(db), signupPlacesUsed(db)])
  // Admins don't take a place; an account that was already waiting stays waiting.
  const waiting = target.status === 'waiting' || (target.role === 'user' && used >= signupLimit)
  const [reopened] = await db
    .update(user)
    .set({
      deletedAt: null,
      updatedAt: new Date(),
      ...(waiting
        ? { approvalStatus: 'waiting' as const, approvedAt: null, approvedBy: null }
        : {}),
    })
    // Only if it's still the same closed account (two restores at once: one wins).
    .where(
      and(eq(user.id, userId), isNotNull(user.deletedAt), eq(user.deletedAt, target.deletedAt)),
    )
    .returning({ id: user.id })
  if (!reopened) return { restored: false, waiting: false }
  return { restored: true, waiting }
}
