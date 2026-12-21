import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { PageHeader } from '@/components/page-header'
import { SettingsView } from '@/components/settings/settings-view'
import { getSession } from '@/lib/session'
import { getSettingsData } from '@/lib/settings'

export const metadata: Metadata = { title: 'Settings' }

export default async function SettingsPage() {
  const session = await getSession()
  if (!session) redirect('/login')
  const data = await getSettingsData(session.user.id, session.session.token)
  return (
    <div className="mx-auto max-w-290">
      <PageHeader
        title="Settings"
        description="Pick a section. Changes save automatically unless a section asks you to confirm."
      />
      <Suspense>
        <SettingsView data={data} />
      </Suspense>
    </div>
  )
}
