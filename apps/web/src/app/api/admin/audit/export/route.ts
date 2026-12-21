import { AUDIT_CATEGORIES, type AuditCategory, listAudit } from '@/lib/admin/queries'
import { getSession, isAdminRole } from '@/lib/session'

export const dynamic = 'force-dynamic'

/**
 * One CSV cell. Cells a spreadsheet would run as a formula (=, +, -, @, tab, CR) get a
 * leading apostrophe, since names and reasons come from users.
 */
function cell(v: unknown) {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Audit log → CSV, with the same filters as the screen. */
export async function GET(request: Request) {
  const session = await getSession()
  if (!session || !isAdminRole(session.user.role)) {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  const p = new URL(request.url).searchParams
  const category = AUDIT_CATEGORIES.includes(p.get('category') as AuditCategory)
    ? (p.get('category') as AuditCategory)
    : 'all'
  const range = p.get('range')
  const days = range && /^\d+$/.test(range) ? Number(range) : null
  const { list } = await listAudit({
    category,
    actor: p.get('actor') || 'all',
    days,
    q: (p.get('q') ?? '').slice(0, 100),
    // Every matching row: the export is the complete record, never silently cut short.
    limit: null,
  })
  const header = ['event_id', 'time_utc', 'admin', 'action', 'user', 'before', 'after', 'reason']
  const lines = list.map((e) =>
    [
      e.id,
      e.createdAt,
      e.actorEmail,
      e.action,
      e.targetEmail ?? '',
      e.before,
      e.after,
      e.reason ?? '',
    ]
      .map(cell)
      .join(','),
  )
  const day = new Date().toISOString().slice(0, 10)
  return new Response([header.join(','), ...lines].join('\r\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="keepmint-audit-${day}.csv"`,
      'cache-control': 'private, no-store',
    },
  })
}
