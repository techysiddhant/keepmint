import { preferencesPatchSchema, resolvePreferences } from '@keepmint/core'
import { user } from '@keepmint/db'
import { eq, sql } from 'drizzle-orm'
import { getDb } from '@/lib/db'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'

/** Settings → AI & sorting: saves the switches and summary length that were changed. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = preferencesPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })

  const [row] = await getDb()
    .update(user)
    // Merge, so a change to one switch never resets the others.
    .set({
      preferences: sql`${user.preferences} || ${JSON.stringify(parsed.data)}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(user.id, session.user.id))
    .returning({ preferences: user.preferences })
  return Response.json({ preferences: resolvePreferences(row?.preferences) })
}
