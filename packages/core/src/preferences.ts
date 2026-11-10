import { z } from 'zod'

/** Settings → AI & sorting: how much Keepmint does for each new link. */
export const SUMMARY_LENGTHS = ['short', 'detailed'] as const
export type SummaryLength = (typeof SUMMARY_LENGTHS)[number]

export type UserPreferences = {
  summaryLength: SummaryLength
  /** Sort new links into collections (off: everything lands in Unsorted). */
  autoSort: boolean
  /** Write a summary for each link. */
  summaries: boolean
  /** Offer to group related Unsorted links into a new collection. */
  suggestCollections: boolean
  /** Send low-confidence picks to AI review instead of filing them straight away. */
  askWhenUnsure: boolean
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  summaryLength: 'short',
  autoSort: true,
  summaries: true,
  suggestCollections: true,
  askWhenUnsure: true,
}

/** A change from Settings: any subset of the preferences. */
export const preferencesPatchSchema = z
  .object({
    summaryLength: z.enum(SUMMARY_LENGTHS),
    autoSort: z.boolean(),
    summaries: z.boolean(),
    suggestCollections: z.boolean(),
    askWhenUnsure: z.boolean(),
  })
  .partial()
  .strict()
export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>

/** Stored preferences (possibly partial or from an older version) with defaults filled in. */
export function resolvePreferences(stored: unknown): UserPreferences {
  const prefs = { ...DEFAULT_PREFERENCES }
  if (!stored || typeof stored !== 'object') return prefs
  // Key by key, so one unknown value (say from an older version) only resets that setting.
  const shape = preferencesPatchSchema.shape
  for (const key of Object.keys(shape) as (keyof UserPreferences)[]) {
    const parsed = shape[key].safeParse((stored as Record<string, unknown>)[key])
    if (parsed.success && parsed.data !== undefined) {
      ;(prefs as Record<string, unknown>)[key] = parsed.data
    }
  }
  return prefs
}
