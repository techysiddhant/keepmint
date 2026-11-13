import { importApprovedEmail, importDeniedEmail } from '@keepmint/email'
import { z } from 'zod'
import {
  AdminRefused,
  decideImport,
  LIMIT_DURATIONS,
  MAX_DAILY_LIMIT,
  MAX_IMPORT_AI_SORTS,
  resetUsage,
  setAiEnabled,
  setKillSwitch,
  setLimit,
  setSuspended,
} from '@/lib/admin/actions'
import { atLimitUserIds } from '@/lib/admin/queries'
import { sendEmail } from '@/lib/email'
import { serverEnv } from '@/lib/env'
import { sameOrigin } from '@/lib/request'
import { getSession, isAdminRole } from '@/lib/session'

const ids = z.array(z.string().min(1).max(64)).min(1).max(500)
const reason = z.string().max(140).nullable().default(null)

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset'), userIds: ids, reason }),
  // "Reset everyone at the limit": the server works out who, so there's no size cap.
  z.object({ action: z.literal('reset_at_limit'), reason }),
  z.object({
    action: z.literal('limit'),
    userIds: ids,
    limit: z.number().int().min(1).max(MAX_DAILY_LIMIT).nullable(),
    duration: z.enum(LIMIT_DURATIONS),
    resetToday: z.boolean().default(false),
    reason,
  }),
  z.object({ action: z.literal('ai'), userId: z.string().min(1), enabled: z.boolean(), reason }),
  z.object({
    action: z.literal('suspend'),
    userId: z.string().min(1),
    suspended: z.boolean(),
    reason,
  }),
  z.object({ action: z.literal('kill_switch'), on: z.boolean(), reason }),
  z.object({
    action: z.literal('import_approve'),
    requestId: z.uuid(),
    aiSorts: z.number().int().min(1).max(MAX_IMPORT_AI_SORTS),
  }),
  z.object({
    action: z.literal('import_deny'),
    requestId: z.uuid(),
    note: z.string().max(300).nullable().default(null),
  }),
])

/** Every admin change goes through here; each one is written to the audit log with it. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  const role = session?.user.role ?? ''
  // 404, like the admin pages: their existence isn't revealed.
  if (!session || !isAdminRole(role)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = actionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })
  const actor = { id: session.user.id, email: session.user.email, role }
  const a = parsed.data
  try {
    switch (a.action) {
      case 'reset':
        return Response.json(await resetUsage(actor, a.userIds, a.reason))
      case 'reset_at_limit': {
        const atLimit = await atLimitUserIds(session.user.timezone ?? 'UTC', actor.id)
        if (!atLimit.length) return Response.json({ changed: 0, skipped: 0 })
        return Response.json(await resetUsage(actor, atLimit, a.reason))
      }
      case 'limit':
        return Response.json(await setLimit(actor, a.userIds, a))
      case 'ai':
        await setAiEnabled(actor, a.userId, a.enabled, a.reason)
        return Response.json({ ok: true })
      case 'suspend':
        await setSuspended(actor, a.userId, a.suspended, a.reason)
        return Response.json({ ok: true })
      case 'kill_switch':
        await setKillSwitch(actor, a.on, a.reason)
        return Response.json({ ok: true })
      case 'import_approve':
      case 'import_deny': {
        const approve = a.action === 'import_approve'
        const who = await decideImport(
          actor,
          a.requestId,
          approve ? { approve, aiSorts: a.aiSorts } : { approve, note: a.note },
        )
        // After the commit: a failed email never undoes the decision (the user still sees it
        // in Settings), but the admin is told.
        const appUrl = serverEnv().BETTER_AUTH_URL
        try {
          await sendEmail(
            who.email,
            approve
              ? await importApprovedEmail({ appUrl, name: who.name, aiSorts: a.aiSorts })
              : await importDeniedEmail({ appUrl, name: who.name, note: a.note }),
          )
          return Response.json({ ok: true, emailed: true })
        } catch (err) {
          console.error('[admin] import email failed', err)
          return Response.json({ ok: true, emailed: false })
        }
      }
    }
  } catch (err) {
    if (err instanceof AdminRefused) {
      return Response.json({ error: 'refused', message: err.message }, { status: 409 })
    }
    throw err
  }
}
