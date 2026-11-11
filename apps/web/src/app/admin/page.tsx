import type { Metadata } from 'next'
import { AdminHeading } from '@/components/admin/admin-shell'
import { OverviewView } from '@/components/admin/overview-view'
import { getOverview } from '@/lib/admin/queries'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'Overview' }

export default async function AdminOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>
}) {
  const admin = await requireAdmin()
  const range = (await searchParams).range === '30' ? 30 : 7
  const tz = admin.timezone ?? 'UTC'
  const data = await getOverview(range, tz)
  const today = new Date().toLocaleDateString('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  })
  return (
    <>
      <AdminHeading title="Beta at a glance" sub={`${today} · live`} />
      <OverviewView data={data} />
    </>
  )
}
