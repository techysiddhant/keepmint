import type { Metadata } from 'next'
import { AdminHeading } from '@/components/admin/admin-shell'
import { SignupsView } from '@/components/admin/signups-view'
import { signupOverview } from '@/lib/admin/queries'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'Sign-ups' }

export default async function AdminSignupsPage() {
  const admin = await requireAdmin()
  const data = await signupOverview()
  return (
    <>
      <AdminHeading
        title="Sign-ups"
        sub={`${data.used.toLocaleString()} of ${data.limit.toLocaleString()} places used · ${data.waiting.length.toLocaleString()} waiting`}
      />
      <SignupsView data={data} adminTz={admin.timezone ?? 'UTC'} />
    </>
  )
}
