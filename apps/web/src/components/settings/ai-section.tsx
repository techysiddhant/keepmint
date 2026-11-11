'use client'

import { SUMMARY_LENGTHS, type SummaryLength, type UserPreferences } from '@keepmint/core'
import { SparklesIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { useSyncStatus } from '@/components/library/use-library'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { Section } from './section'

type Toggle = Exclude<keyof UserPreferences, 'summaryLength'>

const TOGGLES: { key: Toggle; label: string; desc: string }[] = [
  {
    key: 'autoSort',
    label: 'Sort new links into collections',
    desc: 'The AI files each save where it belongs. Off means everything lands in Unsorted.',
  },
  {
    key: 'summaries',
    label: 'Write summaries',
    desc: 'A short TL;DR for every link.',
  },
  {
    key: 'suggestCollections',
    label: 'Suggest new collections',
    desc: 'When several links look related, offer to group them.',
  },
  {
    key: 'askWhenUnsure',
    label: 'Ask me when unsure',
    desc: 'Low-confidence picks go to a quick review instead of being filed silently.',
  },
]

const LENGTHS: Record<SummaryLength, { label: string; note: string }> = {
  short: { label: 'Short', note: 'Two short sentences.' },
  detailed: { label: 'Detailed', note: 'A paragraph covering the main points.' },
}

/** AI & sorting: what Keepmint does with each new link. Changes save straight away. */
export function AiSection({ initial }: { initial: UserPreferences }) {
  const router = useRouter()
  const { online } = useSyncStatus()
  const [prefs, setPrefs] = useState(initial)
  const [saving, setSaving] = useState(false)

  const save = async (patch: Partial<UserPreferences>, done: string) => {
    const before = prefs
    setPrefs({ ...prefs, ...patch })
    setSaving(true)
    try {
      const res = await fetch('/api/settings/preferences', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error(String(res.status))
      const body = (await res.json()) as { preferences: UserPreferences }
      setPrefs(body.preferences)
      // Tabs switch without a server round trip: refresh the page's copy, so coming back to
      // this section shows what was just saved.
      router.refresh()
      toast(done)
    } catch {
      setPrefs(before)
      toast.error('Couldn’t save that. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  const locked = saving || !online
  return (
    <Section
      id="ai"
      icon={SparklesIcon}
      tile="bg-yellow"
      title="AI & sorting"
      description="Decide how much Keepmint does for you. Applies to links you save from now on."
      className="gap-1.5"
    >
      {!online && (
        <p className="text-[13px] font-semibold text-muted-foreground">
          You’re offline. Changes here need a connection.
        </p>
      )}
      {TOGGLES.map((t) => (
        <div key={t.key} className="flex items-center gap-3.5 border-t-2 border-line py-3.5">
          <div className="flex min-w-0 flex-1 flex-col">
            <strong id={`ai-${t.key}`} className="text-[15px]">
              {t.label}
            </strong>
            <span id={`ai-${t.key}-d`} className="text-sm text-muted-foreground">
              {t.desc}
            </span>
          </div>
          <Switch
            checked={prefs[t.key]}
            disabled={locked}
            aria-labelledby={`ai-${t.key}`}
            aria-describedby={`ai-${t.key}-d`}
            onCheckedChange={(on) => void save({ [t.key]: on }, `${t.label}: ${on ? 'on' : 'off'}`)}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3.5 border-t-2 border-line pt-3.5">
        <div className="flex min-w-55 flex-1 flex-col">
          <strong id="sl-l" className="text-[15px]">
            Summary length
          </strong>
          <span className="text-sm text-muted-foreground">
            {prefs.summaries ? LENGTHS[prefs.summaryLength].note : 'Summaries are off.'}
          </span>
        </div>
        <div
          role="radiogroup"
          aria-labelledby="sl-l"
          className="flex gap-1 rounded-xl border-2 border-border p-0.75"
        >
          {SUMMARY_LENGTHS.map((l) => (
            // biome-ignore lint/a11y/useSemanticElements: a segmented control, as in the design
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={prefs.summaryLength === l}
              disabled={locked || !prefs.summaries}
              onClick={() =>
                prefs.summaryLength !== l &&
                void save({ summaryLength: l }, `${LENGTHS[l].label} summaries`)
              }
              className={cn(
                'h-9 rounded-[9px] px-3.5 text-sm font-bold disabled:opacity-50',
                prefs.summaryLength === l ? 'bg-foreground text-background' : 'hover:bg-muted',
              )}
            >
              {LENGTHS[l].label}
            </button>
          ))}
        </div>
      </div>
    </Section>
  )
}
