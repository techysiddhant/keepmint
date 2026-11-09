import type { Metadata } from 'next'
import { PageHeader } from '@/components/page-header'
import { OfflineSettings } from '@/components/settings/offline-settings'
import { Card, CardContent } from '@/components/ui/card'

export const metadata: Metadata = { title: 'Settings' }

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Changes save automatically unless a section asks you to confirm."
      />
      <div className="flex max-w-200 flex-col gap-6">
        <OfflineSettings />
        <Card>
          <CardContent className="text-muted-foreground">
            Plan, profile, AI and account settings are coming in a later phase.
          </CardContent>
        </Card>
      </div>
    </>
  )
}
