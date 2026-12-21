import { getImportState, startImport } from '@/lib/import'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'
import { importStartSchema, MAX_IMPORT_REQUEST_BYTES } from '@/lib/validation/import'

/** Import access, the one-time AI sorts left, and the latest import's progress. */
export async function GET() {
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  return Response.json(await getImportState(session.user.id), {
    headers: { 'cache-control': 'no-store' },
  })
}

/**
 * The body as text, or null once it passes `max` bytes. Counts what actually arrives, so a
 * chunked request (no Content-Length) or a wrong header can't get past the limit.
 */
async function readLimited(request: Request, max: number) {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

/** Starts an import from the links the dialog read out of the bookmarks file. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  // The dialog keeps each request under this; a bigger one is refused with a clear reason.
  if (Number(request.headers.get('content-length') ?? 0) > MAX_IMPORT_REQUEST_BYTES) {
    return Response.json({ error: 'too_large' }, { status: 413 })
  }
  const body = await readLimited(request, MAX_IMPORT_REQUEST_BYTES).catch(() => '')
  if (body === null) return Response.json({ error: 'too_large' }, { status: 413 })
  let json: unknown = null
  try {
    json = JSON.parse(body)
  } catch {}
  const parsed = importStartSchema.safeParse(json)
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })
  const result = await startImport(session.user.id, parsed.data)
  if (!result.ok) {
    const status = result.error === 'not_approved' ? 403 : 409
    return Response.json({ error: result.error }, { status })
  }
  return Response.json(result)
}
