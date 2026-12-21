import type { Metadata } from 'next'
import { UsageView } from '@/components/admin/usage-view'
import { listAudit, listUsage, USAGE_FILTERS, type UsageFilter } from '@/lib/admin/queries'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'AI usage' }

export default async function AdminUsagePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string; page?: string }>
}) {
  const admin = await requireAdmin()
  const sp = await searchParams
  const q = (sp.q ?? '').slice(0, 100)
  const filter = USAGE_FILTERS.includes(sp.filter as UsageFilter)
    ? (sp.filter as UsageFilter)
    : 'all'
  const [data, recent] = await Promise.all([
    listUsage({
      q,
      filter,
      page: Number(sp.page) || 0,
      adminTz: admin.timezone ?? 'UTC',
      viewerId: admin.id,
    }),
    listAudit({ category: 'all', actor: 'all', days: null, q: '', limit: 4 }),
  ])
  return (
    <UsageView
      data={data}
      q={q}
      filter={filter}
      recent={recent.list}
      adminTz={admin.timezone ?? 'UTC'}
    />
  )
}
