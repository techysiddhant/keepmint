/** Fallbacks used when a row in `app_settings` is missing. The rows themselves are seeded by migration 0001. */
export const DEFAULTS = {
  dailyAiLimit: 50,
  importAllowance: 300,
  dailySpendCeilingUsd: 3,
  reviewConfidenceThreshold: 0.6,
} as const

/**
 * Version of the Terms and Privacy Policy a user agrees to at sign-up (the pages'
 * "Last updated" date). Bump it whenever either page changes in a way that needs new consent.
 */
export const LEGAL_VERSION = '2026-11-02'

export const AI_MODEL = 'claude-haiku-5-5'

/** USD per million tokens for AI_MODEL. Keep in sync with the provider's pricing page. */
export const AI_PRICE_PER_MTOK = { input: 0.1, output: 0.5 } as const

/** Characters of page text sent to the model (~1,200 tokens). */
export const AI_INPUT_CHAR_LIMIT = 5000

export const LINK_TYPES = [
  'article',
  'video',
  'repo',
  'thread',
  'recipe',
  'product',
  'podcast',
  'pdf',
  'job',
  'other',
] as const
export type LinkType = (typeof LINK_TYPES)[number]

export const LINK_STATUSES = [
  'queued',
  'processing',
  'done',
  'needs_review',
  'no_ai',
  'failed',
] as const
export type LinkStatus = (typeof LINK_STATUSES)[number]

export const AI_SKIP_REASONS = [
  'daily_limit',
  'ai_disabled',
  'kill_switch',
  'spend_ceiling',
  'import_over_allowance',
  /** The user turned off both sorting and summaries in Settings → AI & sorting. */
  'turned_off',
] as const
export type AiSkipReason = (typeof AI_SKIP_REASONS)[number]

export const COLLECTION_COLORS = ['violet', 'pink', 'yellow', 'mint', 'sky', 'lilac'] as const
export type CollectionColor = (typeof COLLECTION_COLORS)[number]

/** Names of pg-boss queues shared by the web app (producer) and the worker (consumer). */
export const QUEUES = {
  processLink: 'process-link',
  processImport: 'process-import',
  fillCollection: 'fill-collection',
  ping: 'ping',
  /** Nightly copy of AI call totals into ai_spend_daily (no deletes). */
  spendRollup: 'spend-rollup',
} as const

/** "Try a sample link" in the Add link dialog and the first-run screen. */
export const SAMPLE_LINKS = [
  { label: 'A YouTube video', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' },
  { label: 'An article', url: 'https://paulgraham.com/greatwork.html' },
  { label: 'A GitHub repo', url: 'https://github.com/shadcn-ui/ui' },
] as const
