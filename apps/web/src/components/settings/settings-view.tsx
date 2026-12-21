'use client'

import {
  CloudIcon,
  DownloadIcon,
  GaugeIcon,
  LockIcon,
  type LucideIcon,
  SparklesIcon,
  UserIcon,
} from 'lucide-react'
import { usePathname, useSearchParams } from 'next/navigation'
import type { SettingsData } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { AccountSection } from './account-section'
import { AiSection } from './ai-section'
import { DataSection } from './data-section'
import { OfflineSettings } from './offline-settings'
import { PlanSection } from './plan-section'
import { ProfileSection } from './profile-section'

const SECTIONS = [
  { key: 'plan', label: 'Plan & usage', icon: GaugeIcon },
  { key: 'profile', label: 'Profile', icon: UserIcon },
  { key: 'ai', label: 'AI & sorting', icon: SparklesIcon },
  { key: 'offline', label: 'Offline & storage', icon: CloudIcon },
  { key: 'data', label: 'Import & export', icon: DownloadIcon },
  { key: 'account', label: 'Account', icon: LockIcon },
] as const satisfies readonly { key: string; label: string; icon: LucideIcon }[]

type SectionKey = (typeof SECTIONS)[number]['key']
const isSection = (v: string | null): v is SectionKey => SECTIONS.some((s) => s.key === v)

/** Settings: a section list (left on desktop, a scrolling row on phones) and one section. */
export function SettingsView({ data }: { data: SettingsData }) {
  const pathname = usePathname()
  const param = useSearchParams().get('section')
  // In the address (?section=), so a link or the email-change callback opens the right one.
  const current: SectionKey = isSection(param) ? param : 'plan'
  // Only the address changes (Next keeps useSearchParams in step): no trip to the server, so
  // tabs switch instantly and work offline.
  const pick = (key: SectionKey) =>
    window.history.replaceState(null, '', `${pathname}?section=${key}`)

  return (
    <div className="grid items-start gap-5 desktop:grid-cols-[220px_minmax(0,1fr)]">
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex gap-1 overflow-x-auto pb-0.5 desktop:sticky desktop:top-23 desktop:flex-col"
      >
        {SECTIONS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`tab-${key}`}
            aria-selected={current === key}
            aria-controls={`sec-${key}`}
            onClick={() => pick(key)}
            className={cn(
              'flex shrink-0 items-center gap-2.5 rounded-xl border-2 px-3 py-2.5 text-left text-sm font-bold whitespace-nowrap',
              current === key ? 'border-foreground bg-muted' : 'border-transparent hover:bg-muted',
            )}
          >
            <Icon aria-hidden className="size-4" strokeWidth={2.2} />
            {label}
          </button>
        ))}
      </div>
      <div className="min-w-0">
        {current === 'plan' && <PlanSection data={data} />}
        {current === 'profile' && <ProfileSection data={data} />}
        {current === 'ai' && <AiSection initial={data.preferences} />}
        {current === 'offline' && <OfflineSettings />}
        {current === 'data' && <DataSection />}
        {current === 'account' && <AccountSection data={data} />}
      </div>
    </div>
  )
}
