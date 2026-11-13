import { getAppSettings } from '@keepmint/db'
import type { Metadata } from 'next'
import { AdminHeading } from '@/components/admin/admin-shell'
import { ImportsView } from '@/components/admin/imports-view'
import { listImportRequests } from '@/lib/admin/queries'
import { getDb } from '@/lib/db'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'Import requests' }

export default async function AdminImportsPage() {
  const admin = await requireAdmin()
  const [requests, settings] = await Promise.all([listImportRequests(), getAppSettings(getDb())])
  // A closed account's request can't be answered, so it isn't waiting.
  const pending = requests.filter((r) => r.status === 'pending' && !r.closed).length
  return (
    <>
      <AdminHeading
        title="Import requests"
        sub={
          pending
            ? `${pending} waiting for an answer`
            : 'Nobody is waiting. New requests show up here.'
        }
      />
      <ImportsView
        requests={requests}
        defaultAiSorts={settings.defaultImportAllowance}
        adminTz={admin.timezone ?? 'UTC'}
      />
    </>
  )
}
