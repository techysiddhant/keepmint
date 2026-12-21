import 'server-only'
import { randomUUID } from 'node:crypto'
import {
  COLLECTION_COLORS,
  cleanCollectionName,
  detectTypeFromHost,
  parseLinkInput,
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
import { enqueueImportCheck, enqueueLinks } from '@/server/jobs/queue'
import { getDb } from './db'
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
  if (job) await restartIfStalled(job)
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

/** An import's check-ins run every 1–10 minutes; this long without one means they stopped. */
const STALLED_CHECK_MS = 30 * 60 * 1000

/**
 * The daily sweep restarts silent imports, but someone watching their import shouldn't wait
 * for it: when its check-ins have gone quiet, send a new one now. The dedup id inside
 * enqueueImportCheck keeps a burst of polls from starting more than one.
 */
async function restartIfStalled(job: typeof importJobs.$inferSelect) {
  if (job.status !== 'saving' && job.status !== 'sorting') return
  const last = (job.lastCheckAt ?? job.createdAt).getTime()
  if (Date.now() - last < STALLED_CHECK_MS) return
  await enqueueImportCheck(job.id, 0)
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
      ? (job.folders ?? []).filter((f) => (f.used ?? f.selected) && f.path).length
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

  let queued: { jobId: string; linkIds: string[]; collectionIds: string[] } | null = null
  const result = await db.transaction(async (tx): Promise<StartResult> => {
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
        total: input.links.length + input.alreadySaved,
        skippedDuplicates: input.links.length - fresh.length + input.alreadySaved,
      })
      .returning({ id: importJobs.id })
    if (!job) throw new Error('import job not created')

    // Folders → collections: an existing collection with the same name is reused. One read
    // for the existing ones, one insert for the rest (a name taken meanwhile is looked up).
    const collectionIds = new Map<string, string>()
    const createdIds: string[] = []
    if (input.foldersToCollections) {
      const byKey = new Map<string, string>()
      for (const f of fresh) if (f.folder) byKey.set(f.folder.toLowerCase(), f.folder)
      const keys = [...byKey.keys()]
      const findExisting = async (wanted: string[]) => {
        for (let i = 0; i < wanted.length; i += 1000) {
          const found = await tx
            .select({ id: collections.id, key: sql<string>`lower(${collections.name})` })
            .from(collections)
            .where(
              and(
                eq(collections.userId, userId),
                isNull(collections.deletedAt),
                inArray(sql`lower(${collections.name})`, wanted.slice(i, i + 1000)),
              ),
            )
          for (const c of found) collectionIds.set(c.key, c.id)
        }
      }
      await findExisting(keys)
      const missing = keys.filter((k) => !collectionIds.has(k))
      if (missing.length) {
        const [{ count } = { count: 0 }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(collections)
          .where(eq(collections.userId, userId))
        const rows = missing.map((key, n) => ({
          id: randomUUID(),
          userId,
          name: byKey.get(key) as string,
          color: COLLECTION_COLORS[(count + n) % COLLECTION_COLORS.length],
        }))
        for (let i = 0; i < rows.length; i += 500) {
          const made = await tx
            .insert(collections)
            .values(rows.slice(i, i + 500))
            .onConflictDoNothing()
            .returning({ id: collections.id, key: sql<string>`lower(${collections.name})` })
          for (const c of made) {
            collectionIds.set(c.key, c.id)
            createdIds.push(c.id)
          }
        }
        // Any name that conflicted was made meanwhile: use that one.
        await findExisting(missing.filter((k) => !collectionIds.has(k)))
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

    // "Collections from your folders" in the summary: the folder collections these links
    // actually went into (a selected folder whose links were all duplicates doesn't count).
    if (input.foldersToCollections && ids.length) {
      const used = await tx
        .selectDistinct({ name: sql<string>`lower(${collections.name})` })
        .from(links)
        .innerJoin(collections, eq(collections.id, links.collectionId))
        .where(eq(links.importJobId, job.id))
      const usedNames = new Set(used.map((u) => u.name))
      await tx
        .update(importJobs)
        .set({
          folders: input.folders.map((f) => ({
            path: f.name,
            count: f.count,
            selected: f.selected,
            used: f.selected && usedNames.has(f.name.trim().toLowerCase()),
          })),
        })
        .where(eq(importJobs.id, job.id))
    }

    queued = { jobId: job.id, linkIds: ids, collectionIds: createdIds }
    return { ok: true, jobId: job.id, saved: ids.length, skipped: input.links.length - ids.length }
  })
  // After the commit (the job routes must see the rows). Imported links run in their own,
  // smaller lane, so a big import never holds up a link someone saves meanwhile. Links whose
  // job couldn't be sent stay `queued` and are picked up by the daily sweep.
  // Set inside the transaction callback (TypeScript can't see that), hence the cast.
  const done = queued as { jobId: string; linkIds: string[]; collectionIds: string[] } | null
  if (done) {
    const { jobId, linkIds, collectionIds } = done
    // This transaction ran a while, and its rows got sync versions when they were written.
    // A device that synced meanwhile may already be past those versions, so give the rows
    // fresh ones now (an update does that), or they'd never reach it.
    try {
      await db.execute(sql`update links set updated_at = now() where import_job_id = ${jobId}`)
      if (collectionIds.length) {
        await db
          .update(collections)
          .set({ updatedAt: new Date() })
          .where(inArray(collections.id, collectionIds))
      }
    } catch (err) {
      // The import's first check-in refreshes the collections again, and every link gets a
      // new version when it's read, so nothing stays hidden from a device.
      console.error('[import] could not refresh sync versions', (err as Error)?.name)
    }
    await enqueueLinks(linkIds, 'import')
    await enqueueImportCheck(jobId, 20)
  }
  return result
}
