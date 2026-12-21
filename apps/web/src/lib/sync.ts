import 'server-only'
import {
  type AiUsage,
  detectTypeFromHost,
  IMPORT_STUCK_AFTER_MS,
  parseLinkInput,
  STUCK_AFTER_MS,
  SYNC_PULL_LIMIT,
  type SyncCollection,
  type SyncLink,
  type SyncPullResponse,
  type SyncResult,
  type syncChangeSchema,
  urlHash,
} from '@keepmint/core'
import {
  type AppSettings,
  aiCorrections,
  aiUsedToday,
  collectionSuggestions,
  collections,
  effectiveDailyLimit,
  getAppSettings,
  links,
  user,
} from '@keepmint/db'
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { after } from 'next/server'
import type { z } from 'zod'
import { enqueue, enqueueLinks } from '@/server/jobs/queue'
import { getDb } from './db'

type Change = z.output<typeof syncChangeSchema>
type Db = ReturnType<typeof getDb>
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Postgres error code from a driver or drizzle-wrapped error. */
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } }
  return e.code ?? e.cause?.code
}

/** Drops keys whose value is undefined, so "not sent" never becomes "set to null". */
function withoutUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

async function createLink(
  userId: string,
  c: Extract<Change, { kind: 'link.create' }>,
): Promise<SyncResult> {
  const url = parseLinkInput(c.url)
  if (!url) return { id: c.id, ok: false, error: 'invalid_url' }
  const hash = await urlHash(url.href)
  const db = getDb()

  // The job is sent after the row is committed (the job route must be able to read it).
  let created = false
  const result = await db.transaction(async (tx): Promise<SyncResult> => {
    // A retried push: the row is already here.
    const [same] = await tx.select({ userId: links.userId }).from(links).where(eq(links.id, c.id))
    if (same) {
      return same.userId === userId
        ? { id: c.id, ok: true }
        : { id: c.id, ok: false, error: 'not_allowed' }
    }

    // Already in the library: merge instead of saving a second copy (no AI spent).
    const [dup] = await tx
      .select({ id: links.id, readLater: links.readLater })
      .from(links)
      .where(and(eq(links.userId, userId), eq(links.urlHash, hash), isNull(links.deletedAt)))
    if (dup) {
      if (c.readLater && !dup.readLater) {
        await tx
          .update(links)
          .set({ readLater: true, readLaterRank: Date.now() })
          .where(eq(links.id, dup.id))
      }
      return { id: c.id, ok: true, duplicateOf: dup.id }
    }

    const savedAt = new Date(c.savedAt)
    await tx.insert(links).values({
      id: c.id,
      userId,
      url: url.href,
      urlHash: hash,
      site: url.hostname.replace(/^www\./, ''),
      type: detectTypeFromHost(url) ?? 'article',
      status: 'queued',
      readLater: c.readLater,
      readLaterRank: c.readLater ? Date.now() : null,
      // Device clocks can be wrong; never accept a save time from the future.
      savedAt: savedAt.getTime() > Date.now() ? new Date() : savedAt,
    })
    created = true
    return { id: c.id, ok: true }
  })
  // If this fails the link stays `queued`: the daily sweep or the user's Retry sends it again.
  if (created) await enqueueLinks([c.id])
  return result
}

async function ownsLiveCollection(tx: Tx | Db, userId: string, id: string) {
  const [row] = await tx
    .select({ id: collections.id })
    .from(collections)
    .where(
      and(eq(collections.id, id), eq(collections.userId, userId), isNull(collections.deletedAt)),
    )
  return Boolean(row)
}

/** For an UPDATE that files a link: a link waiting for AI review no longer is. */
const answeredReview = {
  status: sql`case when ${links.status} = 'needs_review' then 'done'::link_status else ${links.status} end`,
  reviewedAt: sql`case when ${links.status} = 'needs_review' then now() else ${links.reviewedAt} end`,
}

async function applyChange(userId: string, c: Change): Promise<SyncResult> {
  const db = getDb()
  const ownLink = and(eq(links.id, c.id), eq(links.userId, userId), isNull(links.deletedAt))
  const ownCollection = and(
    eq(collections.id, c.id),
    eq(collections.userId, userId),
    isNull(collections.deletedAt),
  )
  const notFound = { id: c.id, ok: false, error: 'not_found' } as const

  switch (c.kind) {
    case 'link.create':
      try {
        return await createLink(userId, c)
      } catch (err) {
        // Two pushes raced to save the same URL; the second now finds the first as a duplicate.
        if (pgCode(err) === '23505') return createLink(userId, c)
        throw err
      }

    case 'link.update': {
      const { collectionId, readLater, readLaterRank, readState, ...rest } = c.patch
      if (collectionId && !(await ownsLiveCollection(db, userId, collectionId))) return notFound
      const set = withoutUndefined({
        ...rest,
        collectionId,
        // Added to Read later goes to the bottom of the queue; "Move to top" sends a rank.
        ...(readLater !== undefined
          ? { readLater, readLaterRank: readLater ? (readLaterRank ?? Date.now()) : null }
          : { readLaterRank }),
        // Already-finished links keep their finish time (bulk "Mark read" mustn't reorder them).
        ...(readState !== undefined
          ? {
              readState,
              finishedAt: readState === 'done' ? sql`coalesce(${links.finishedAt}, now())` : null,
            }
          : {}),
        // Filing a link by hand answers the AI review for it (same statement, so the two
        // can't get out of step).
        ...(collectionId !== undefined ? answeredReview : {}),
      })
      // Nothing to change (drizzle refuses an empty SET): just report whether it exists.
      if (!Object.keys(set).length) {
        const [row] = await db.select({ id: links.id }).from(links).where(ownLink)
        return row ? { id: c.id, ok: true } : notFound
      }
      const rows = await db.update(links).set(set).where(ownLink).returning({ id: links.id })
      return rows.length ? { id: c.id, ok: true } : notFound
    }

    case 'link.retry': {
      const retried = await db.transaction(async (tx) => {
        const rows = await tx
          .update(links)
          .set({ status: 'queued', attempts: 0, failReason: null, aiSkipReason: null })
          .where(
            and(
              ownLink,
              or(
                inArray(links.status, ['failed', 'no_ai']),
                // A stuck link: its job was lost, so it would otherwise never finish.
                // Imported links wait much longer (their turn, then the Batch API).
                and(
                  inArray(links.status, ['queued', 'processing']),
                  lt(
                    links.updatedAt,
                    sql`now() - (case when ${links.source} = 'import' then ${IMPORT_STUCK_AFTER_MS}::int else ${STUCK_AFTER_MS}::int end) * interval '1 millisecond'`,
                  ),
                ),
              ),
            ),
          )
          .returning({ id: links.id })
        return rows.length > 0
      })
      if (!retried) return notFound
      await enqueueLinks([c.id])
      return { id: c.id, ok: true }
    }

    case 'link.restore':
      try {
        const rows = await db
          .update(links)
          .set({ deletedAt: null })
          .where(and(eq(links.id, c.id), eq(links.userId, userId), isNotNull(links.deletedAt)))
          .returning({ id: links.id })
        return rows.length ? { id: c.id, ok: true } : notFound
      } catch (err) {
        // The same URL was saved again since the delete; keep that copy.
        if (pgCode(err) === '23505') return { id: c.id, ok: false, error: 'already_saved' }
        throw err
      }

    case 'link.review':
      return db.transaction(async (tx) => {
        const [link] = await tx
          .select({ title: links.title, url: links.url, suggested: links.aiSuggestedCollection })
          .from(links)
          // Only links waiting for review; a stale panel can't mark a link mid-processing done.
          .where(and(ownLink, eq(links.status, 'needs_review')))
        if (!link) return notFound
        if (c.collectionId && !(await ownsLiveCollection(tx, userId, c.collectionId))) {
          return notFound
        }
        await tx
          .update(links)
          .set({ collectionId: c.collectionId, status: 'done', reviewedAt: new Date() })
          .where(ownLink)
        // The user's pick becomes an example in future prompts (5 newest are used).
        if (c.collectionId) {
          await tx.insert(aiCorrections).values({
            userId,
            linkId: c.id,
            title: (link.title ?? link.url).slice(0, 300),
            suggested: link.suggested,
            chosenCollectionId: c.collectionId,
          })
        }
        return { id: c.id, ok: true }
      })

    case 'link.delete':
      // Soft delete: the row stays (sync needs it, and nothing is erased).
      await db
        .update(links)
        .set({ deletedAt: new Date() })
        .where(and(eq(links.id, c.id), eq(links.userId, userId), isNull(links.deletedAt)))
      return { id: c.id, ok: true }

    case 'collection.create': {
      const [existing] = await db
        .select({ userId: collections.userId })
        .from(collections)
        .where(eq(collections.id, c.id))
      if (existing) {
        return existing.userId === userId
          ? { id: c.id, ok: true }
          : { id: c.id, ok: false, error: 'not_allowed' }
      }
      try {
        await db.transaction(async (tx) => {
          await tx.insert(collections).values({
            id: c.id,
            userId,
            name: c.name,
            color: c.color,
            description: c.description || null,
          })
        })
        if (c.aiFill) {
          const sent = await enqueue([
            { message: { job: 'fill-collection', collectionId: c.id }, flow: 'collections' },
          ])
          // Nothing else would ever send it again: run it here, after the response (one AI
          // call and one update; it checks the collection's state itself).
          if (!sent) {
            after(() =>
              import('@/server/jobs/fill-collection')
                .then(({ fillCollection }) => fillCollection(c.id))
                .catch((err) =>
                  console.error('[sync] fill collection failed', (err as Error)?.name),
                ),
            )
          }
        }
        return { id: c.id, ok: true }
      } catch (err) {
        if (pgCode(err) === '23505') return { id: c.id, ok: false, error: 'name_taken' }
        throw err
      }
    }

    case 'collection.update':
      try {
        const set = withoutUndefined(c.patch)
        if (!Object.keys(set).length) {
          const [row] = await db
            .select({ id: collections.id })
            .from(collections)
            .where(ownCollection)
          return row ? { id: c.id, ok: true } : notFound
        }
        const rows = await db
          .update(collections)
          .set(set)
          .where(ownCollection)
          .returning({ id: collections.id })
        return rows.length ? { id: c.id, ok: true } : notFound
      } catch (err) {
        if (pgCode(err) === '23505') return { id: c.id, ok: false, error: 'name_taken' }
        throw err
      }

    case 'collection.delete':
      return db.transaction(async (tx) => {
        const rows = await tx
          .update(collections)
          .set({ deletedAt: new Date() })
          .where(ownCollection)
          .returning({ id: collections.id })
        if (rows.length) {
          // Its links move to Unsorted; they are not deleted.
          await tx
            .update(links)
            .set({ collectionId: null })
            .where(and(eq(links.userId, userId), eq(links.collectionId, c.id)))
        }
        return { id: c.id, ok: true }
      })

    case 'collection.restore':
      try {
        return await db.transaction(async (tx) => {
          // Idempotent: a large undo arrives as several restores of the same collection,
          // each carrying a slice of its links.
          const rows = await tx
            .update(collections)
            .set({ deletedAt: null })
            .where(and(eq(collections.id, c.id), eq(collections.userId, userId)))
            .returning({ id: collections.id })
          if (!rows.length) return notFound
          // Only links still sitting in Unsorted go back; ones moved since stay put.
          if (c.linkIds.length) {
            await tx
              .update(links)
              .set({ collectionId: c.id })
              .where(
                and(
                  eq(links.userId, userId),
                  inArray(links.id, c.linkIds),
                  isNull(links.collectionId),
                  isNull(links.deletedAt),
                ),
              )
          }
          return { id: c.id, ok: true }
        })
      } catch (err) {
        if (pgCode(err) === '23505') return { id: c.id, ok: false, error: 'name_taken' }
        throw err
      }

    case 'suggestion.accept':
      try {
        return await db.transaction(async (tx) => {
          const [sug] = await tx
            .select()
            .from(collectionSuggestions)
            .where(
              and(
                eq(collectionSuggestions.id, c.id),
                eq(collectionSuggestions.userId, userId),
                eq(collectionSuggestions.status, 'open'),
              ),
            )
          if (!sug) return notFound
          // The user may have made a collection with this name since; then fill that one.
          const [existing] = await tx
            .select({ id: collections.id })
            .from(collections)
            .where(
              and(
                eq(collections.userId, userId),
                isNull(collections.deletedAt),
                sql`lower(${collections.name}) = lower(${sug.name})`,
              ),
            )
          const targetId = existing?.id ?? c.collectionId
          if (!existing) {
            await tx.insert(collections).values({
              id: c.collectionId,
              userId,
              name: sug.name,
              color: c.color,
              aiCreated: true,
            })
          }
          if (sug.linkIds.length) {
            await tx
              .update(links)
              .set({ collectionId: targetId, ...answeredReview })
              .where(
                and(
                  eq(links.userId, userId),
                  inArray(links.id, sug.linkIds),
                  isNull(links.collectionId),
                  isNull(links.deletedAt),
                ),
              )
          }
          await tx
            .update(collectionSuggestions)
            .set({ status: 'accepted', decidedAt: new Date() })
            .where(eq(collectionSuggestions.id, c.id))
          return { id: c.id, ok: true }
        })
      } catch (err) {
        if (pgCode(err) === '23505') return { id: c.id, ok: false, error: 'name_taken' }
        throw err
      }

    case 'suggestion.dismiss': {
      const rows = await db
        .update(collectionSuggestions)
        .set({ status: 'dismissed', decidedAt: new Date() })
        .where(
          and(
            eq(collectionSuggestions.id, c.id),
            eq(collectionSuggestions.userId, userId),
            eq(collectionSuggestions.status, 'open'),
          ),
        )
        .returning({ id: collectionSuggestions.id })
      return rows.length ? { id: c.id, ok: true } : notFound
    }
  }
}

/** Applies changes in order; one bad change doesn't stop the rest. */
export async function pushChanges(userId: string, changes: Change[]): Promise<SyncResult[]> {
  const results: SyncResult[] = []
  for (const change of changes) results.push(await applyChange(userId, change))
  return results
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

function toSyncLink(r: typeof links.$inferSelect): SyncLink {
  return {
    id: r.id,
    url: r.url,
    site: r.site,
    title: r.title,
    description: r.description,
    imageUrl: r.imageUrl,
    type: r.type,
    summary: r.summary,
    tags: r.tags,
    collectionId: r.collectionId,
    note: r.note,
    status: r.status,
    aiSkipReason: r.aiSkipReason,
    aiSuggestedCollection: r.aiSuggestedCollection,
    readLater: r.readLater,
    readLaterRank: r.readLaterRank,
    readState: r.readState,
    readProgress: r.readProgress,
    finishedAt: iso(r.finishedAt),
    readMinutes: r.readMinutes,
    hasPageCopy: Boolean(r.contentKey),
    imported: r.source === 'import',
    contentBytes: r.contentBytes,
    failReason: r.failReason,
    savedAt: r.savedAt.toISOString(),
    processedAt: iso(r.processedAt),
    updatedAt: r.updatedAt.toISOString(),
    serverVersion: r.serverVersion,
    deletedAt: iso(r.deletedAt),
  }
}

function toSyncCollection(r: typeof collections.$inferSelect): SyncCollection {
  return {
    id: r.id,
    name: r.name,
    color: r.color as SyncCollection['color'],
    description: r.description,
    pinned: r.pinned,
    aiCreated: r.aiCreated,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    serverVersion: r.serverVersion,
    deletedAt: iso(r.deletedAt),
  }
}

/**
 * app_settings change rarely (admin edits) but pulls run every few seconds per active
 * user, so each server instance reuses them for a short while.
 */
const SETTINGS_TTL_MS = 30_000
let settingsCache: { value: AppSettings; at: number } | undefined

async function cachedAppSettings(db: Db) {
  if (!settingsCache || Date.now() - settingsCache.at > SETTINGS_TTL_MS) {
    settingsCache = { value: await getAppSettings(db), at: Date.now() }
  }
  return settingsCache.value
}

export async function aiUsageFor(userId: string): Promise<AiUsage> {
  const db = getDb()
  const [[owner], settings] = await Promise.all([
    db
      .select({
        timezone: user.timezone,
        aiEnabled: user.aiEnabled,
        dailyAiLimit: user.dailyAiLimit,
        dailyAiLimitUntil: user.dailyAiLimitUntil,
      })
      .from(user)
      .where(eq(user.id, userId)),
    cachedAppSettings(db),
  ])
  if (!owner) return { used: 0, limit: 0, enabled: false }
  return {
    used: await aiUsedToday(db, userId, owner.timezone),
    limit: effectiveDailyLimit(owner, settings),
    enabled: owner.aiEnabled && !settings.aiKillSwitch,
  }
}

/**
 * Rows changed after `since` (deletes included), oldest first. Links and collections
 * share one version sequence, so the merged list gives a single cursor.
 */
export async function pullChanges(userId: string, since: number): Promise<SyncPullResponse> {
  const db = getDb()
  const [linkRows, collectionRows, usage, suggestions] = await Promise.all([
    db
      .select()
      .from(links)
      .where(and(eq(links.userId, userId), gt(links.serverVersion, since)))
      .orderBy(asc(links.serverVersion))
      .limit(SYNC_PULL_LIMIT + 1),
    db
      .select()
      .from(collections)
      .where(and(eq(collections.userId, userId), gt(collections.serverVersion, since)))
      .orderBy(asc(collections.serverVersion))
      .limit(SYNC_PULL_LIMIT + 1),
    aiUsageFor(userId),
    db
      .select({
        id: collectionSuggestions.id,
        name: collectionSuggestions.name,
        reason: collectionSuggestions.reason,
        linkIds: collectionSuggestions.linkIds,
      })
      .from(collectionSuggestions)
      .where(
        and(eq(collectionSuggestions.userId, userId), eq(collectionSuggestions.status, 'open')),
      ),
  ])
  const merged = [
    ...linkRows.map((r) => ({ v: r.serverVersion, link: r })),
    ...collectionRows.map((r) => ({ v: r.serverVersion, collection: r })),
  ].sort((a, b) => a.v - b.v)
  const page = merged.slice(0, SYNC_PULL_LIMIT)
  return {
    links: page.flatMap((e) => ('link' in e && e.link ? [toSyncLink(e.link)] : [])),
    collections: page.flatMap((e) =>
      'collection' in e && e.collection ? [toSyncCollection(e.collection)] : [],
    ),
    cursor: page.at(-1)?.v ?? since,
    hasMore: merged.length > SYNC_PULL_LIMIT,
    usage,
    suggestions,
  }
}
