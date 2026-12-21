import type { Metadata } from 'next'
import { AuditView } from '@/components/admin/audit-view'
import { AUDIT_CATEGORIES, type AuditCategory, listAudit } from '@/lib/admin/queries'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'Audit log' }

/** "1" = today (last 24 h), "7", "30", or all time. */
const RANGES = ['1', '7', '30', 'all'] as const

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; actor?: string; range?: string; category?: string }>
}) {
  const admin = await requireAdmin()
  const sp = await searchParams
  const range = RANGES.includes(sp.range as (typeof RANGES)[number]) ? (sp.range as string) : '30'
  const q = (sp.q ?? '').slice(0, 100)
  const actor = sp.actor || 'all'
  const category = AUDIT_CATEGORIES.includes(sp.category as AuditCategory)
    ? (sp.category as AuditCategory)
    : 'all'
  const data = await listAudit({
    category,
    actor,
    days: range === 'all' ? null : Number(range),
    q,
    limit: 500,
  })
  return (
    <AuditView
      data={data}
      q={q}
      actor={actor}
      range={range}
      category={category}
      adminTz={admin.timezone ?? 'UTC'}
    />
  )
}
