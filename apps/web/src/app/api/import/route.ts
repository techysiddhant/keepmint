import { getImportState, startImport } from '@/lib/import'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'
import { importStartSchema } from '@/lib/validation/import'

/** Import access, the one-time AI sorts left, and the latest import's progress. */
export async function GET() {
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  return Response.json(await getImportState(session.user.id), {
    headers: { 'cache-control': 'no-store' },
  })
}

/** Starts an import from the links the dialog read out of the bookmarks file. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const parsed = importStartSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })
  const result = await startImport(session.user.id, parsed.data)
  if (!result.ok) {
    const status = result.error === 'not_approved' ? 403 : 409
    return Response.json({ error: result.error }, { status })
  }
  return Response.json(result)
}
