import { requestImport } from '@/lib/import'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'
import { importRequestSchema } from '@/lib/validation/import'

/** "Request access" to importing bookmarks, with an optional note for the admins. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = importRequestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })
  const result = await requestImport(session.user.id, parsed.data.message)
  if (result === 'missing') return Response.json({ error: 'unauthorized' }, { status: 401 })
  return Response.json({ ok: true, approved: result === 'approved' })
}
