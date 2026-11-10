'use client'

import { DownloadIcon } from 'lucide-react'
import { useSyncStatus } from '@/components/library/use-library'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Section } from './section'

/** Import & export: importing opens in a later phase; export works now. */
export function DataSection() {
  const { online } = useSyncStatus()
  // Offline there's nothing to download from, so the link becomes a disabled button.
  const exportLink = (format: 'html' | 'json', label: string) =>
    online ? (
      <a
        href={`/api/export?format=${format}`}
        download
        className={buttonVariants({ variant: 'outline' })}
      >
        {label}
      </a>
    ) : (
      <Button variant="outline" disabled>
        {label}
      </Button>
    )
  return (
    <Section
      id="data"
      icon={DownloadIcon}
      tile="bg-mint"
      title="Import & export"
      description="Bring your bookmarks in. Take your data out any time."
    >
      <div className="grid gap-3.5 tablet:grid-cols-2">
        <div className="flex flex-col gap-2.5 rounded-[14px] border-2 border-dashed border-line p-4">
          <span className="flex flex-wrap items-center gap-2">
            <strong>Import browser bookmarks</strong>
            <Badge variant="secondary">Coming soon</Badge>
          </span>
          <span className="text-sm text-muted-foreground">
            Bring in bookmarks from Chrome, Safari, Firefox or Edge and Keepmint sorts them for you.
            Importing opens to beta users soon.
          </span>
        </div>
        <div className="flex flex-col gap-2.5 rounded-[14px] border-2 border-border p-4">
          <strong>Export your data</strong>
          <span className="text-sm text-muted-foreground">
            Links, notes, tags and collections. HTML opens in any browser and imports as bookmarks;
            JSON is for developers.
          </span>
          <div className="flex flex-wrap gap-2">
            {exportLink('html', 'Export HTML')}
            {exportLink('json', 'Export JSON')}
          </div>
          {!online && (
            <span className="text-[13px] font-semibold text-muted-foreground">
              Exporting needs a connection.
            </span>
          )}
        </div>
      </div>
    </Section>
  )
}
