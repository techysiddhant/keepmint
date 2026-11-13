import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  COLLECTION_COLORS,
  cleanCollectionName,
  detectTypeFromHost,
  parseLinkInput,
  QUEUES,
  urlHash,
} from '@keepmint/core'
import {
  collections,
  importBatchItems,
  importJobs,
  importRequests,
  links,
  user,
} from '@keepmint/db'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { fromDrizzle } from 'pg-boss'
import { getDb } from './db'
import { getBoss } from './queue'
import type { ImportStart } from './validation/import'

/** Where an import stands, for the dialog's progress and summary steps. */
export type ImportJobView = {
  id: string
  status: 'saving' | 'sorting' | 'done' | 'failed'
  fileName: string
  /** Links sent to Keepmint (after the folders the user left out). */
  total: number
  /** Already in the library, repeated in the file, or not a web link. */
  skipped: number
  saved: number
  /** Links whose page has been read (whatever happened next). */
  read: number
  sortedByAi: number
  withoutAi: number
  failed: number
  /** Read and waiting for their AI sort (Batch API). */
  waitingForAi: number
  collectionsFromFolders: number
  createdAt: string
  finishedAt: string | null
}

export type ImportState = {
  access: 'none' | 'requested' | 'approved' | 'denied'
  /** One-time AI sorts for imports still unused. */
  aiLeft: number
  request: {
    status: 'pending' | 'approved' | 'denied'
    adminNote: string | null
    requestedAt: string
  } | null
  /** The latest import, if any. */
  job: ImportJobView | null
}

export async function getImportState(userId: string): Promise<ImportState> {
  const db = getDb()
  const [[u], [request], [job]] = await Promise.all([
    db
      .select({
        access: user.importAccess,
        allowance: user.importAiAllowance,
        used: user.importAiUsed,
      })
      .from(user)
      .where(eq(user.id, userId)),
    db
      .select()
      .from(importRequests)
      .where(eq(importRequests.userId, userId))
      .orderBy(desc(importRequests.requestedAt))
      .limit(1),
    db
      .select()
      .from(importJobs)
      .where(eq(importJobs.userId, userId))
      .orderBy(desc(importJobs.createdAt))
      .limit(1),
  ])
  return {
    access: u?.access ?? 'none',
    aiLeft: Math.max(0, (u?.allowance ?? 0) - (u?.used ?? 0)),
    request: request
      ? {
          status: request.status,
          adminNote: request.status === 'denied' ? request.adminNote : null,
          requestedAt: request.requestedAt.toISOString(),
        }
      : null,
    job: job ? await jobView(job) : null,
  }
}

async function jobView(job: typeof importJobs.$inferSelect): Promise<ImportJobView> {
  const [c] = await getDb()
    .select({
      saved: sql<number>`count(*)::int`,
      queued: sql<number>`(count(*) filter (where ${links.status} = 'queued'))::int`,
      reading: sql<number>`(count(*) filter (where ${links.status} = 'processing' and i.link_id is null))::int`,
      waiting: sql<number>`(count(*) filter (where ${links.status} = 'processing' and i.link_id is not null))::int`,
      sorted: sql<number>`(count(*) filter (where ${links.status} in ('done', 'needs_review') and ${links.summary} is not null))::int`,
      failed: sql<number>`(count(*) filter (where ${links.status} = 'failed'))::int`,
    })
    .from(links)
    .leftJoin(sql`${importBatchItems} i`, sql`i.link_id = ${links.id} and i.done_at is null`)
    .where(eq(links.importJobId, job.id))
  const saved = c?.saved ?? 0
  const queued = c?.queued ?? 0
  const reading = c?.reading ?? 0
  const waiting = c?.waiting ?? 0
  const sorted = c?.sorted ?? 0
  const failed = c?.failed ?? 0
  return {
    id: job.id,
    status:
      job.status === 'done' || job.status === 'failed' || job.status === 'sorting'
        ? job.status
        : 'saving',
    fileName: job.fileName,
    total: job.total,
    skipped: job.skippedDuplicates,
    saved,
    read: saved - queued - reading,
    sortedByAi: sorted,
    withoutAi: Math.max(0, saved - queued - reading - waiting - sorted - failed),
    failed,
    waitingForAi: waiting,
    collectionsFromFolders: job.foldersToCollections
      ? (job.folders ?? []).filter((f) => f.selected && f.path).length
      : 0,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  }
}

/** "Request access": one open request per user (the database enforces it too). */
export async function requestImport(userId: string, message: string | null) {
  const db = getDb()
  return db.transaction(async (tx) => {
    const [u] = await tx
      .select({ access: user.importAccess })
      .from(user)
      .where(eq(user.id, userId))
      .for('update')
    if (!u) return 'missing' as const
    if (u.access === 'approved') return 'approved' as const
    if (u.access === 'requested') return 'ok' as const
    await tx
      .insert(importRequests)
      .values({ userId, message: message || null })
      .onConflictDoNothing()
    await tx.update(user).set({ importAccess: 'requested' }).where(eq(user.id, userId))
    return 'ok' as const
  })
}

export type StartResult =
  | { ok: true; jobId: string; saved: number; skipped: number }
  | { ok: false; error: 'not_approved' | 'busy' | 'nothing_new' }

/**
 * Saves the links read from the user's bookmarks file in one go (folders becoming
 * collections if asked), queues each one to be read, and starts the import's check-ins.
 * Links already in the library are skipped; nothing in it changes.
 */
export async function startImport(userId: string, input: ImportStart): Promise<StartResult> {
  const db = getDb()

  // Clean, hash and de-duplicate within the file (first one wins).
  const seen = new Set<string>()
  const wanted: {
    href: string
    host: URL
    hash: string
    title: string | null
    folder: string | null
    addedAt: number | null
  }[] = []
  for (const l of input.links) {
    const url = parseLinkInput(l.url)
    if (!url) continue
    const hash = await urlHash(url.href)
    if (seen.has(hash)) continue
    seen.add(hash)
    wanted.push({
      href: url.href,
      host: url,
      hash,
      title: l.title?.replace(/\s+/g, ' ').trim().slice(0, 500) || null,
      folder: cleanCollectionName(l.folder),
      addedAt: l.addedAt,
    })
  }

  return db.transaction(async (tx) => {
    const [u] = await tx
      .select({ access: user.importAccess, deletedAt: user.deletedAt })
      .from(user)
      .where(eq(user.id, userId))
      // One import saving at a time: a second "Import" click waits here and then sees the first.
      .for('update')
    if (!u || u.deletedAt || u.access !== 'approved') return { ok: false, error: 'not_approved' }
    const [running] = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      // Only while links are still being saved: one waiting for AI results (that can take
      // hours) doesn't stop the next file.
      .where(and(eq(importJobs.userId, userId), eq(importJobs.status, 'saving')))
    if (running) return { ok: false, error: 'busy' }

    const existing = new Set<string>()
    for (let i = 0; i < wanted.length; i += 1000) {
      const rows = await tx
        .select({ hash: links.urlHash })
        .from(links)
        .where(
          and(
            eq(links.userId, userId),
            isNull(links.deletedAt),
            inArray(
              links.urlHash,
              wanted.slice(i, i + 1000).map((w) => w.hash),
            ),
          ),
        )
      for (const r of rows) existing.add(r.hash)
    }
    const fresh = wanted.filter((w) => !existing.has(w.hash))
    if (!fresh.length) return { ok: false, error: 'nothing_new' }

    const [job] = await tx
      .insert(importJobs)
      .values({
        userId,
        status: 'saving',
        fileKey: null,
        fileName: input.fileName,
        browser: input.browser,
        folders: input.folders.map((f) => ({ path: f.name, count: f.count, selected: f.selected })),
        foldersToCollections: input.foldersToCollections,
        total: input.links.length,
        skippedDuplicates: input.links.length - fresh.length,
      })
      .returning({ id: importJobs.id })
    if (!job) throw new Error('import job not created')

    // Folders → collections: an existing collection with the same name is reused.
    const collectionIds = new Map<string, string>()
    if (input.foldersToCollections) {
      const names = [...new Set(fresh.map((f) => f.folder).filter((f): f is string => !!f))]
      let [{ count } = { count: 0 }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(collections)
        .where(eq(collections.userId, userId))
      for (const name of names) {
        const key = name.toLowerCase()
        if (collectionIds.has(key)) continue
        const [found] = await tx
          .select({ id: collections.id })
          .from(collections)
          .where(
            and(
              eq(collections.userId, userId),
              isNull(collections.deletedAt),
              sql`lower(${collections.name}) = ${key}`,
            ),
          )
        if (found) {
          collectionIds.set(key, found.id)
          continue
        }
        const id = randomUUID()
        await tx.insert(collections).values({
          id,
          userId,
          name,
          color: COLLECTION_COLORS[count % COLLECTION_COLORS.length],
        })
        count++
        collectionIds.set(key, id)
      }
    }

    const now = Date.now()
    const ids: string[] = []
    for (let i = 0; i < fresh.length; i += 500) {
      const rows = await tx
        .insert(links)
        .values(
          fresh.slice(i, i + 500).map((f) => ({
            id: randomUUID(),
            userId,
            url: f.href,
            urlHash: f.hash,
            site: f.host.hostname.replace(/^www\./, ''),
            // The bookmark's own name until the page is read.
            title: f.title,
            type: detectTypeFromHost(f.host) ?? 'article',
            status: 'queued' as const,
            source: 'import' as const,
            importJobId: job.id,
            collectionId: f.folder ? (collectionIds.get(f.folder.toLowerCase()) ?? null) : null,
            // When it was bookmarked; never in the future.
            savedAt: new Date(f.addedAt && f.addedAt < now ? f.addedAt : now),
          })),
        )
        .onConflictDoNothing()
        .returning({ id: links.id })
      for (const r of rows) ids.push(r.id)
    }

    // Same transaction as the rows. Imported links wait behind everyday saves (priority -1),
    // so a big import never holds up a link someone saves meanwhile.
    const boss = await getBoss()
    const options = { db: fromDrizzle(tx, sql) }
    await boss.insert(
      QUEUES.processLink,
      ids.map((linkId) => ({ data: { linkId }, priority: -1 })),
      options,
    )
    await boss.send(
      QUEUES.processImport,
      { jobId: job.id },
      { ...options, startAfter: 20, singletonKey: job.id },
    )
    return { ok: true, jobId: job.id, saved: ids.length, skipped: input.links.length - ids.length }
  })
}
