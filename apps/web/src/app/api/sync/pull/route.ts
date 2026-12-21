import { isPullCursor } from '@keepmint/core'
import { user } from '@keepmint/db'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { getDb } from '@/lib/db'
import { getSession } from '@/lib/session'
import { pullChanges } from '@/lib/sync'

export const dynamic = 'force-dynamic'

/** Everything that changed after `?after=<cursor>` (see PullCursor), deletes included. */
export async function GET(request: Request) {
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const params = new URL(request.url).searchParams
  // A tab still running the previous app version (numeric `since` cursor): refuse rather than
  // answer in a shape it would misread. Its pull just fails until the new version loads, and
  // then the device re-reads everything once with the new cursor.
  if (params.has('since') && !params.has('after')) {
    return Response.json({ error: 'client_outdated' }, { status: 409 })
  }
  const after = params.get('after') ?? ''
  if (!isPullCursor(after)) return Response.json({ error: 'invalid_after' }, { status: 400 })
  // "Last active" for the admin, written at most every 5 minutes per person.
  await getDb()
    .update(user)
    .set({ lastActiveAt: new Date() })
    .where(
      and(
        eq(user.id, session.user.id),
        or(isNull(user.lastActiveAt), lt(user.lastActiveAt, new Date(Date.now() - 5 * 60_000))),
      ),
    )
  return Response.json(await pullChanges(session.user.id, after), {
    headers: { 'cache-control': 'no-store' },
  })
}
