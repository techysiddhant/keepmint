import { randomUUID } from 'node:crypto'
import {
  AI_MODEL,
  type AiSkipReason,
  type CleanLinkAiOutput,
  COLLECTION_COLORS,
  type LinkStatus,
  type LinkType,
  localDay,
  normalizeLinkUrl,
  resolvePreferences,
  type SummaryLength,
  type UserPreferences,
} from '@keepmint/core'
import {
  type AppSettings,
  aiCorrections,
  collectionSuggestions,
  collections,
  effectiveDailyLimit,
  getAppSettings,
  importBatchItems,
  importJobs,
  links,
  urlSummaryCache,
  user,
} from '@keepmint/db'
import { and, desc, eq, gte, isNull, lt, or, sql } from 'drizzle-orm'
import { db } from './db'
import {
  AiCallError,
  type AiCollection,
  type AiCorrection,
  type AiUsageInfo,
  buildPageInput,
  pickCollection,
  sortLink,
} from './lib/ai'
import {
  aiBlockReason,
  recordAiCall,
  refund,
  refundImportSort,
  reserve,
  reserveImportSort,
  safeError,
} from './lib/ai-budget'
import { storePageCopy } from './lib/r2'
import { estimateReadMinutes, type PageRead, readPage } from './lib/read-page'
import type { Logger } from './log'
import { log, reportError } from './log'

export type ProcessLinkData = { linkId: string }

const MAX_ATTEMPTS = 3
/**
 * A link left in `processing` longer than this belongs to a dead run and may be taken
 * over: a job route can't run past Vercel's 5 minutes, so a live run is never this old.
 */
const STALE_PROCESSING_MS = 5.5 * 60 * 1000
const CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** Page copies are kept for reading material, not for videos, repos or posts. */
const COPY_TYPES: LinkType[] = ['article', 'recipe']
const LONG_FORM_CHARS = 3000

const GENERIC_FAILURE = 'Something went wrong reading this link. Try again.'
export const AI_FAILURE = 'Couldn’t summarise this link right now. Try again in a minute.'

type LinkPatch = Partial<typeof links.$inferInsert>

/**
 * Per-link context: its logger, the claim it holds, the job's abort signal, a reserved
 * daily sort (to give back on error) and the outcome.
 */
type Ctx = {
  log: Logger
  linkId: string
  /** `links.attempts` set by this run's claim: the ownership token for its writes. */
  attempt: number
  signal?: AbortSignal
  reservedDay: string | null
  /** An import AI sort taken but not yet handed to a batch (given back on error). */
  importReserved?: boolean
  outcome?: { status: LinkStatus; reason?: string | null; collection?: string | null }
}

/** This run no longer owns the link (another run took it over) or the job was cancelled. */
class LostClaimError extends Error {
  constructor(readonly aborted: boolean) {
    super(aborted ? 'job cancelled' : 'claim taken over by another run')
  }
}

/** Only the run whose claim is still current may write the result. */
const owned = (ctx: Ctx) =>
  and(
    eq(links.id, ctx.linkId),
    eq(links.attempts, ctx.attempt),
    eq(links.status, 'processing'),
    isNull(links.deletedAt),
  )

/** Checked before each paid AI call: stop if cancelled or no longer the owner. */
async function assertOwned(ctx: Ctx) {
  if (ctx.signal?.aborted) throw new LostClaimError(true)
  const [row] = await db.select({ id: links.id }).from(links).where(owned(ctx))
  if (!row) throw new LostClaimError(false)
}

async function finish(ctx: Ctx, status: LinkStatus, patch: LinkPatch = {}) {
  const rows = await db
    .update(links)
    .set({ ...patch, status, processedAt: new Date() })
    .where(owned(ctx))
    .returning({ id: links.id })
  if (!rows.length) throw new LostClaimError(false)
  ctx.outcome = {
    status,
    reason: patch.failReason ?? patch.aiSkipReason,
    collection: patch.aiSuggestedCollection,
  }
}

/**
 * Runs one link through the pipeline. Any failure ends the link as `failed`; the only error
 * it rethrows is a cancelled job, so the queue retries it instead of marking it complete.
 */
export async function processLink(linkId: string, signal?: AbortSignal) {
  const [row] = await db
    .select({
      link: links,
      timezone: user.timezone,
      aiEnabled: user.aiEnabled,
      dailyAiLimit: user.dailyAiLimit,
      dailyAiLimitUntil: user.dailyAiLimitUntil,
      preferences: user.preferences,
      userDeletedAt: user.deletedAt,
    })
    .from(links)
    .innerJoin(user, eq(user.id, links.userId))
    .where(eq(links.id, linkId))
  // Deleted, already finished, or picked up twice: nothing to do.
  if (!row || row.link.deletedAt || row.userDeletedAt) {
    return log.debug({ linkId }, 'skipped: link or account deleted')
  }
  // Claim it atomically: queued, or `processing` left behind by a dead run. A second copy
  // of the job (a queue retry while the first is still running) finds nothing to claim.
  const [claim] = await db
    .update(links)
    .set({ status: 'processing', attempts: sql`${links.attempts} + 1`, failReason: null })
    .where(
      and(
        eq(links.id, linkId),
        isNull(links.deletedAt),
        or(
          eq(links.status, 'queued'),
          and(
            eq(links.status, 'processing'),
            lt(links.updatedAt, new Date(Date.now() - STALE_PROCESSING_MS)),
            // An imported link waiting for its Batch API result isn't stale, just waiting:
            // a late redelivery must not read it again (or take a second import sort).
            sql`not exists (select 1 from ${importBatchItems} i where i.link_id = ${links.id} and i.done_at is null)`,
          ),
        ),
      ),
    )
    .returning({ attempts: links.attempts })
  if (!claim) {
    return log.debug({ linkId, status: row.link.status }, 'skipped: done or already running')
  }
  const link = row.link
  const prefs = resolvePreferences(row.preferences)
  const ctx: Ctx = {
    log: log.child({ linkId, site: link.site }),
    linkId,
    attempt: claim.attempts,
    signal,
    reservedDay: null,
  }
  const started = Date.now()
  ctx.log.info({ attempt: claim.attempts }, 'processing link')

  try {
    if (claim.attempts > MAX_ATTEMPTS) {
      await finish(ctx, 'failed', { failReason: GENERIC_FAILURE })
    } else {
      await runPipeline(ctx, link, row, prefs)
    }
  } catch (err) {
    if (ctx.reservedDay) await refund(link.userId, ctx.reservedDay).catch(() => {})
    if (ctx.importReserved) await refundImportSort(link.userId).catch(() => {})
    if (err instanceof LostClaimError) {
      ctx.log.info({ ms: Date.now() - started }, `stopped: ${err.message}`)
      // A cancelled job is retried by the queue: hand the link back so the retry can claim it
      // at once. A taken-over link belongs to the other run; leave it alone.
      if (err.aborted) {
        await db
          .update(links)
          .set({ status: 'queued' })
          .where(owned(ctx))
          .catch(() => {})
        throw err
      }
      return
    }
    ctx.log.error(safeError(err), 'pipeline crashed')
    reportError(err, { job: 'process-link' }, { linkId: link.id })
    await finish(ctx, 'failed', { failReason: GENERIC_FAILURE }).catch(() => {})
  }

  if (
    prefs.suggestCollections &&
    ctx.outcome?.status === 'needs_review' &&
    ctx.outcome.collection
  ) {
    await maybeSuggestCollection(ctx, link.userId, ctx.outcome.collection)
  }

  const { status = 'failed', reason, collection } = ctx.outcome ?? {}
  const level = status === 'failed' ? 'warn' : 'info'
  ctx.log[level]({ status, reason, collection, ms: Date.now() - started }, `link ${status}`)
}

type LinkRow = typeof links.$inferSelect
type UserRow = {
  timezone: string
  aiEnabled: boolean
  dailyAiLimit: number | null
  dailyAiLimitUntil: Date | null
}

async function runPipeline(ctx: Ctx, link: LinkRow, owner: UserRow, prefs: UserPreferences) {
  const settings = await getAppSettings(db)
  const block = await aiBlockReason(owner, settings)
  if (block) ctx.log.info({ reason: block }, 'AI skipped for this link')

  // Someone already saved this URL: reuse the summary. Doesn't count against the 50.
  // The cache holds short summaries, so someone who asked for detailed ones gets their own.
  const wantsDetailed = prefs.summaries && prefs.summaryLength === 'detailed'
  const cached = wantsDetailed ? null : await readCache(link.urlHash)
  if (cached) {
    ctx.log.info({ hits: cached.hits + 1 }, 'shared cache hit: reusing summary')
    return applyCached(ctx, link, cached, block, settings, prefs)
  }

  const readStarted = Date.now()
  const read = await readPage(link.url)
  if (read.ok) {
    ctx.log.debug(
      { type: read.page.type, chars: read.page.text.length, ms: Date.now() - readStarted },
      'page read',
    )
  } else {
    return finish(ctx, 'failed', { failReason: read.reason })
  }
  const page = read.page
  const metadata: LinkPatch = {
    site: page.site,
    title: page.title,
    description: page.description,
    imageUrl: page.imageUrl,
    ...(page.type ? { type: page.type } : {}),
    readMinutes: estimateReadMinutes(page.text),
  }
  if (block) {
    return finish(ctx, 'no_ai', { ...metadata, aiSkipReason: block })
  }
  // Sorting and summaries both off in Settings: nothing to ask the AI, nothing spent.
  if (!prefs.autoSort && !prefs.summaries) {
    return finish(ctx, 'no_ai', { ...metadata, aiSkipReason: 'turned_off' })
  }
  if (await isImporting(link)) return queueImportSort(ctx, link, page, metadata, prefs)

  await assertOwned(ctx)
  const day = localDay(owner.timezone)
  if (!(await reserve(link.userId, day, effectiveDailyLimit(owner, settings)))) {
    return finish(ctx, 'no_ai', { ...metadata, aiSkipReason: 'daily_limit' })
  }
  ctx.reservedDay = day

  const { list, corrections } = await collectionContext(link.userId)
  let result: Awaited<ReturnType<typeof sortLink>>
  try {
    // Summaries off: the short prompt (nothing is kept, so don't pay for a long one).
    const length = prefs.summaries ? prefs.summaryLength : 'short'
    result = await sortLink(page, list, corrections, length, ctx.signal)
  } catch (err) {
    if (ctx.signal?.aborted) throw new LostClaimError(true)
    if (!(err instanceof AiCallError)) throw err
    await logCall(ctx, link, 'sort', err.usage, err.code)
    await refund(link.userId, day)
    ctx.reservedDay = null
    return finish(ctx, 'failed', { ...metadata, failReason: AI_FAILURE })
  }
  // The call succeeded, so the sort is spent even if a later step fails.
  ctx.reservedDay = null
  await logCall(ctx, link, 'sort', result.usage)

  const out = result.output
  const type = page.type ?? out.type
  const copy = await storeCopy(ctx, link, page, type)
  await applySort(ctx, link, out, {
    metadata,
    type,
    readMinutes: out.readMinutes ?? metadata.readMinutes ?? null,
    copy,
    prefs,
    settings,
  })
}

/**
 * Files a link with the AI's answer (from a normal call or an import batch): summary, tags,
 * collection, and the shared-cache copy. The user's own choices win over the AI's.
 */
async function applySort(
  ctx: Ctx,
  link: LinkRow,
  out: CleanLinkAiOutput,
  o: {
    metadata: LinkPatch
    type: LinkType
    readMinutes: number | null
    copy: { key: string; bytes: number } | null
    prefs: UserPreferences
    settings: AppSettings
  },
) {
  const { metadata, type, readMinutes, copy, prefs, settings } = o
  // "Ask me when unsure" off: low-confidence picks are filed straight away too.
  const confident = !prefs.askWhenUnsure || out.confidence >= settings.reviewConfidenceThreshold

  const mine = await userChoices(link.id)
  // "Sort new links into collections" off: the link stays in Unsorted, nothing to review.
  const collectionId =
    mine.collectionId ??
    (prefs.autoSort ? await resolveCollection(link.userId, out.collection, confident) : null)
  const reviewed = mine.collectionId || confident || !prefs.autoSort

  await finish(ctx, reviewed ? 'done' : 'needs_review', {
    ...metadata,
    type,
    summary: prefs.summaries ? out.summary : null,
    tags: mergeTags(mine.tags, out.tags),
    collectionId,
    aiSuggestedCollection: prefs.autoSort ? out.collection : null,
    aiConfidence: out.confidence,
    readMinutes,
    contentKey: copy?.key ?? null,
    contentBytes: copy?.bytes ?? null,
    aiSkipReason: null,
  })

  // Only successful, login-free reads reach the shared cache.
  const cache = {
    normalizedUrl: normalizeLinkUrl(link.url),
    type,
    site: metadata.site ?? link.site,
    title: metadata.title ?? link.title,
    description: metadata.description ?? link.description,
    imageUrl: metadata.imageUrl ?? link.imageUrl,
    summary: out.summary,
    tags: out.tags,
    readMinutes,
    contentKey: copy?.key ?? null,
    contentBytes: copy?.bytes ?? null,
    model: AI_MODEL,
    refreshedAt: new Date(),
  }
  // Only short summaries go in the shared cache (it serves everyone on the default length).
  if (prefs.summaries && prefs.summaryLength !== 'short') return
  // Best effort: the link is already done, so a cache-write failure must not undo that.
  try {
    await db
      .insert(urlSummaryCache)
      .values({ urlHash: link.urlHash, ...cache })
      .onConflictDoUpdate({ target: urlSummaryCache.urlHash, set: cache })
  } catch (err) {
    ctx.log.warn(safeError(err), 'shared cache write failed')
  }
}

/** Saves a clean text copy for reading offline (articles, recipes and long pages). */
async function storeCopy(ctx: Ctx, link: LinkRow, page: PageRead, type: LinkType | null) {
  const copy =
    (type && COPY_TYPES.includes(type)) || page.text.length >= LONG_FORM_CHARS
      ? await storePageCopy(link.urlHash, page.text)
      : null
  if (copy) ctx.log.debug({ key: copy.key, bytes: copy.bytes }, 'page copy stored')
  return copy
}

// ── Bookmark imports ─────────────────────────────────────────────────────────────────

/**
 * An imported link's first run, while its import is still going. A link that already
 * finished once (failed, or saved without AI) and is retried goes the everyday way, with the
 * daily AI sorts, like any other link — even mid-import.
 */
async function isImporting(link: LinkRow) {
  if (link.source !== 'import' || !link.importJobId || link.processedAt) return false
  const [job] = await db
    .select({ status: importJobs.status })
    .from(importJobs)
    .where(eq(importJobs.id, link.importJobId))
  return job?.status === 'saving' || job?.status === 'sorting'
}

/**
 * An imported link after its page is read. Within the user's one-time import allowance it
 * waits for the next Batch API submission (half price, never the daily sorts); past it,
 * it's saved without AI. Either way its page copy is kept for offline reading.
 */
async function queueImportSort(
  ctx: Ctx,
  link: LinkRow,
  page: PageRead,
  metadata: LinkPatch,
  prefs: UserPreferences,
) {
  const copy = await storeCopy(ctx, link, page, page.type ?? link.type)
  const content = { contentKey: copy?.key ?? null, contentBytes: copy?.bytes ?? null }
  await assertOwned(ctx)
  if (!(await reserveImportSort(link.userId))) {
    return finish(ctx, 'no_ai', { ...metadata, ...content, aiSkipReason: 'import_over_allowance' })
  }
  ctx.importReserved = true
  // Save what was read now; the link stays `processing` until its batch result comes back.
  const rows = await db
    .update(links)
    .set({ ...metadata, ...content })
    .where(owned(ctx))
    .returning({ id: links.id })
  if (!rows.length) throw new LostClaimError(false)
  const length: SummaryLength = prefs.summaries ? prefs.summaryLength : 'short'
  const added = await db
    .insert(importBatchItems)
    .values({
      linkId: link.id,
      jobId: link.importJobId as string,
      userId: link.userId,
      attempt: ctx.attempt,
      knownType: page.type,
      input: buildPageInput(page),
      summaryLength: length,
    })
    // Read again by a newer claim before its result came back: the result goes to this
    // claim instead (only while it's still open).
    .onConflictDoUpdate({
      target: importBatchItems.linkId,
      set: { attempt: ctx.attempt },
      setWhere: isNull(importBatchItems.doneAt),
    })
    .returning({ id: importBatchItems.linkId })
  if (!added.length) {
    // Its batch result was already written: never leave the link waiting for nothing.
    await refundImportSort(link.userId)
    ctx.importReserved = false
    return finish(ctx, 'failed', { failReason: AI_FAILURE })
  }
  ctx.importReserved = false
  ctx.outcome = { status: 'processing', reason: 'waiting for the import batch' }
}

export type BatchItem = typeof importBatchItems.$inferSelect

/** The AI's answer for one imported link (or why there's none), from an ended batch. */
export type BatchOutcome =
  | { ok: true; output: CleanLinkAiOutput; usage: AiUsageInfo }
  | { ok: false; code: string; usage: AiUsageInfo }

/**
 * Writes one batch result to its link: filed like any AI sort, or `failed` (with the import
 * sort given back) when the request errored or expired. Only the claim that queued it may
 * write, so a link the user deleted or retried meanwhile is left alone.
 */
export async function applyImportResult(item: BatchItem, result: BatchOutcome) {
  const ctx: Ctx = {
    log: log.child({ linkId: item.linkId, batchId: item.batchId }),
    linkId: item.linkId,
    attempt: item.attempt,
    reservedDay: null,
  }
  await recordAiCall(ctx.log, {
    userId: item.userId,
    linkId: item.linkId,
    kind: 'import_batch',
    usage: result.usage,
    errorCode: result.ok ? undefined : result.code,
    batchId: item.batchId ?? undefined,
  })
  const [row] = await db
    .select({ link: links, preferences: user.preferences })
    .from(links)
    .innerJoin(user, eq(user.id, links.userId))
    .where(owned(ctx))
  if (!row || row.link.deletedAt) {
    if (!result.ok) await refundImportSort(item.userId)
    return
  }
  try {
    if (!result.ok) {
      await refundImportSort(item.userId)
      return await finish(ctx, 'failed', { failReason: AI_FAILURE })
    }
    const prefs = resolvePreferences(row.preferences)
    const settings = await getAppSettings(db)
    const out = result.output
    const type = item.knownType ?? out.type
    const copy = row.link.contentKey
      ? { key: row.link.contentKey, bytes: row.link.contentBytes ?? 0 }
      : null
    await applySort(ctx, row.link, out, {
      metadata: {},
      type,
      readMinutes: out.readMinutes ?? row.link.readMinutes ?? null,
      copy,
      prefs,
      settings,
    })
    if (
      prefs.suggestCollections &&
      ctx.outcome?.status === 'needs_review' &&
      ctx.outcome.collection
    ) {
      await maybeSuggestCollection(ctx, row.link.userId, ctx.outcome.collection)
    }
  } catch (err) {
    if (err instanceof LostClaimError) return
    throw err
  }
}

async function logCall(
  ctx: Ctx,
  link: LinkRow,
  kind: 'sort' | 'collection_only',
  usage: AiUsageInfo,
  errorCode?: string,
) {
  await recordAiCall(ctx.log, { userId: link.userId, linkId: link.id, kind, usage, errorCode })
}

async function readCache(urlHash: string) {
  const [hit] = await db
    .select()
    .from(urlSummaryCache)
    .where(
      and(
        eq(urlSummaryCache.urlHash, urlHash),
        gte(urlSummaryCache.refreshedAt, new Date(Date.now() - CACHE_MAX_AGE_MS)),
      ),
    )
  return hit ?? null
}

async function applyCached(
  ctx: Ctx,
  link: LinkRow,
  cached: typeof urlSummaryCache.$inferSelect,
  block: AiSkipReason | null,
  settings: AppSettings,
  prefs: UserPreferences,
) {
  await db
    .update(urlSummaryCache)
    .set({ hits: sql`${urlSummaryCache.hits} + 1` })
    .where(eq(urlSummaryCache.urlHash, cached.urlHash))

  let collectionId: string | null = null
  let suggested: string | null = null
  let confidence: number | null = null
  let status: LinkStatus = 'done'
  // Already filed by the user, or sorting turned off: there's nothing to ask the AI.
  if (!block && !link.collectionId && prefs.autoSort) {
    await assertOwned(ctx)
    const { list, corrections } = await collectionContext(link.userId)
    try {
      const { output, usage } = await pickCollection(
        { title: cached.title ?? link.url, summary: cached.summary, tags: cached.tags },
        list,
        corrections,
        ctx.signal,
      )
      await logCall(ctx, link, 'collection_only', usage)
      const confident =
        !prefs.askWhenUnsure || output.confidence >= settings.reviewConfidenceThreshold
      collectionId = await resolveCollection(link.userId, output.collection, confident)
      suggested = output.collection
      confidence = output.confidence
      status = confident ? 'done' : 'needs_review'
    } catch (err) {
      if (ctx.signal?.aborted) throw new LostClaimError(true)
      if (!(err instanceof AiCallError)) throw err
      // The summary is already there; the link just lands in Unsorted.
      await logCall(ctx, link, 'collection_only', err.usage, err.code)
    }
  }

  const mine = await userChoices(link.id)
  await finish(ctx, mine.collectionId ? 'done' : status, {
    type: cached.type,
    site: cached.site,
    title: cached.title,
    description: cached.description,
    imageUrl: cached.imageUrl,
    summary: prefs.summaries ? cached.summary : null,
    tags: mergeTags(mine.tags, cached.tags),
    readMinutes: cached.readMinutes,
    contentKey: cached.contentKey,
    contentBytes: cached.contentBytes,
    collectionId: mine.collectionId ?? collectionId,
    aiSuggestedCollection: suggested,
    aiConfidence: confidence,
    aiSkipReason: null,
  })
}

/**
 * What's on the link right now, read just before saving: the user may have filed or tagged
 * it before a retry or while it was being read, and their choices win over the AI's.
 */
async function userChoices(linkId: string) {
  const [row] = await db
    .select({ collectionId: links.collectionId, tags: links.tags })
    .from(links)
    .where(eq(links.id, linkId))
  return { collectionId: row?.collectionId ?? null, tags: row?.tags ?? [] }
}

const mergeTags = (mine: string[], ai: string[]) => [...new Set([...mine, ...ai])].slice(0, 20)

/** The user's collections (names only, up to 30) and their 5 latest manual filings. */
export async function collectionContext(
  userId: string,
): Promise<{ list: AiCollection[]; corrections: AiCorrection[] }> {
  const [list, corrections] = await Promise.all([
    db
      .select({ name: collections.name, description: collections.description })
      .from(collections)
      .where(and(eq(collections.userId, userId), isNull(collections.deletedAt)))
      .orderBy(desc(collections.pinned), desc(collections.updatedAt))
      .limit(30),
    db
      .select({ title: aiCorrections.title, collection: collections.name })
      .from(aiCorrections)
      .innerJoin(collections, eq(collections.id, aiCorrections.chosenCollectionId))
      // Collections are soft-deleted: a deleted one must not come back through the prompt.
      .where(and(eq(aiCorrections.userId, userId), isNull(collections.deletedAt)))
      .orderBy(desc(aiCorrections.createdAt))
      .limit(5),
  ])
  return { list, corrections }
}

/** Unsorted links needed before Keepmint suggests making a collection for them. */
const SUGGEST_AFTER = 3

/**
 * "Make a 'Keyboards & gear' collection?": when the AI has suggested the same new name for
 * 3+ links still in Unsorted, open a suggestion (no extra AI call). A name the user already
 * accepted or dismissed is never suggested again. Best effort: never fails the link.
 */
async function maybeSuggestCollection(ctx: Ctx, userId: string, name: string) {
  try {
    if (await findCollection(userId, name)) return
    const [prior] = await db
      .select({ id: collectionSuggestions.id })
      .from(collectionSuggestions)
      .where(
        and(
          eq(collectionSuggestions.userId, userId),
          sql`lower(${collectionSuggestions.name}) = lower(${name})`,
        ),
      )
    if (prior) return
    const related = await db
      .select({ id: links.id })
      .from(links)
      .where(
        and(
          eq(links.userId, userId),
          isNull(links.collectionId),
          isNull(links.deletedAt),
          sql`lower(${links.aiSuggestedCollection}) = lower(${name})`,
        ),
      )
      .limit(50)
    if (related.length < SUGGEST_AFTER) return
    await db
      .insert(collectionSuggestions)
      .values({
        userId,
        name,
        reason: `${related.length} links in Unsorted look related.`,
        linkIds: related.map((r) => r.id),
      })
      // Two jobs finishing at once: the open-name unique index keeps one.
      .onConflictDoNothing()
    ctx.log.info({ links: related.length }, 'collection suggested')
  } catch (err) {
    ctx.log.warn(safeError(err), 'collection suggestion failed')
  }
}

async function findCollection(userId: string, name: string) {
  const [match] = await db
    .select({ id: collections.id })
    .from(collections)
    .where(
      and(
        eq(collections.userId, userId),
        isNull(collections.deletedAt),
        sql`lower(${collections.name}) = lower(${name})`,
      ),
    )
  return match?.id ?? null
}

/**
 * The collection to file into, creating it if the name is new. Low-confidence links stay
 * in Unsorted (with the suggestion saved) until the user confirms them in AI review.
 */
async function resolveCollection(userId: string, name: string | null, confident: boolean) {
  if (!name || !confident) return null
  const existing = await findCollection(userId, name)
  if (existing) return existing

  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(collections)
    .where(eq(collections.userId, userId))
  await db
    .insert(collections)
    .values({
      id: randomUUID(),
      userId,
      name,
      color: COLLECTION_COLORS[count % COLLECTION_COLORS.length],
      aiCreated: true,
    })
    // Another job may have just created the same name; then use theirs.
    .onConflictDoNothing()
  return findCollection(userId, name)
}
