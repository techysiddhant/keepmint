import { APIError } from 'better-auth/api'
import { headers } from 'next/headers'
import { softDeleteUser } from '@/lib/account'
import { getAuth } from '@/lib/auth'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'

/**
 * Settings → Account → Delete account. Closes the account (soft delete): it can't log in
 * again, every device is signed out, and nothing is erased — links, collections and
 * consent records stay in the database (an admin can reopen it).
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as {
    confirm?: unknown
    password?: unknown
  } | null
  if (body?.confirm !== 'DELETE') return Response.json({ error: 'confirm' }, { status: 400 })
  if (typeof body.password !== 'string' || !body.password) {
    return Response.json({ error: 'password' }, { status: 400 })
  }

  // The current password, checked by Better Auth itself: a session alone (a borrowed
  // laptop, a stolen cookie) can't close the account.
  const auth = getAuth()
  const requestHeaders = await headers()
  let verified: boolean
  try {
    const r = await auth.api.verifyPassword({
      body: { password: body.password },
      headers: requestHeaders,
    })
    verified = r.status === true
  } catch (err) {
    // Only a wrong password (or no password on the account) is the user's mistake; anything
    // else (database, auth service) is ours, and must not read as "wrong password".
    if (!(err instanceof APIError) || (err.statusCode !== 400 && err.statusCode !== 401)) {
      console.error('[account/close] password check failed', (err as Error)?.name)
      return Response.json({ error: 'unavailable' }, { status: 503 })
    }
    verified = false
  }
  if (!verified) return Response.json({ error: 'password' }, { status: 400 })

  // Ends this session and clears its cookie; softDeleteUser then ends every other one.
  const signOut = await auth.api.signOut({ headers: requestHeaders, asResponse: true })
  await softDeleteUser(session.user.id)

  const res = Response.json({ ok: true })
  for (const cookie of signOut.headers.getSetCookie()) res.headers.append('set-cookie', cookie)
  return res
}
