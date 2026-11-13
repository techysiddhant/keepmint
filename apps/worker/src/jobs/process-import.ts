import { QUEUES, type SummaryLength } from '@keepmint/core'
import { getAppSettings, importBatchItems, importJobs, links, user } from '@keepmint/db'
import * as Sentry from '@sentry/node'
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { Job, PgBoss } from 'pg-boss'
import { db } from '../db'
import { batchEnded, batchResults, readSortResult, sortBatchRequest, submitBatch } from '../lib/ai'
import { aiBlockReason, refundImportSort, safeError } from '../lib/ai-budget'
import { log } from '../logger'
import {
  AI_FAILURE,
  applyImportResult,
  type BatchItem,
  type BatchOutcome,
  collectionContext,
} from './process-link'

export type ProcessImportData = { jobId: string }

/** How often a running import checks in: submit what's ready, collect finished batches. */
const TICK_SECONDS = 30
/** Links per Batch API submission; a smaller group goes out once every link is read. */
const BATCH_SIZE = 100
/**
 * A link mid-read this long without reaching a batch is treated as lost (its worker died
 * for good). Queued links are never lost: they're waiting their turn behind everyday saves.
 */
const LOST_AFTER = sql`interval '30 minutes'`

/**
 * One check-in of a running import (re-sent every 30 s until it's finished):
 * 1. imported links read and within the allowance are sent to the Batch API in groups;
 * 2. ended batches are read and each link is filed;
 * 3. when nothing is left to read or sort, the import is marked done with its totals.
 * Nothing is deleted: batch items stay as the record of what was sent.
 */
export function processImport(boss: PgBoss) {
  return async (jobs: Job<ProcessImportData>[]) => {
    for (const job of jobs) {
      const { jobId } = job.data
      const jlog = log.child({ importJobId: jobId })
      try {
        const done = await tick(jobId, jlog)
        if (!done) {
          await boss.send(
            QUEUES.processImport,
            { jobId },
            { startAfter: TICK_SECONDS, singletonKey: jobId },
          )
        }
      } catch (err) {
        jlog.error(safeError(err), 'import check-in failed')
        Sentry.captureException(err, { tags: { job: 'process-import' }, extra: { jobId } })
        // Try again next time round rather than leaving the import hanging.
        await boss.send(
          QUEUES.processImport,
          { jobId },
          { startAfter: TICK_SECONDS * 2, singletonKey: jobId },
        )
      }
    }
  }
}

type Log = typeof log

async function tick(jobId: string, jlog: Log): Promise<boolean> {
  const [job] = await db.select().from(importJobs).where(eq(importJobs.id, jobId))
  if (!job || job.status === 'done' || job.status === 'failed') return true

  // Links still to be read: queued, or being read now (processing without a batch item).
  const [{ toRead } = { toRead: 0 }] = await db
    .select({ toRead: sql<number>`count(*)::int` })
    .from(links)
    .where(
      and(
        eq(links.importJobId, jobId),
        isNull(links.deletedAt),
        or(
          eq(links.status, 'queued'),
          and(
            eq(links.status, 'processing'),
            sql`not exists (select 1 from ${importBatchItems} i where i.link_id = ${links.id})`,
            sql`${links.updatedAt} > now() - ${LOST_AFTER}`,
          ),
        ),
      ),
    )

  await submitReady(job.userId, jobId, toRead === 0, jlog)
  await collectEnded(jobId, jlog)

  const [{ open } = { open: 0 }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(importBatchItems)
    .where(and(eq(importBatchItems.jobId, jobId), isNull(importBatchItems.doneAt)))

  if (toRead === 0 && open === 0) {
    await finishJob(jobId)
    jlog.info('import finished')
    return true
  }
  // Every link is read; only AI results are outstanding.
  if (toRead === 0 && job.status === 'saving') {
    await db.update(importJobs).set({ status: 'sorting' }).where(eq(importJobs.id, jobId))
  }
  return false
}

/**
 * Sending a batch: its items were claimed (submitted_at set) but the batch id was never
 * saved, so the worker died mid-send. They're never sent again (that could pay twice);
 * after this long they're failed instead, with their sorts given back.
 */
const LOST_SUBMIT_AFTER = sql`interval '30 minutes'`

/**
 * Settles an item without an AI result: the link (if this claim still owns it) gets `patch`,
 * the item is closed and the import sort is given back.
 */
async function settleWithoutAi(
  userId: string,
  item: BatchItem,
  patch: Partial<typeof links.$inferInsert>,
) {
  const [closed] = await db
    .update(importBatchItems)
    .set({ doneAt: new Date() })
    .where(and(eq(importBatchItems.linkId, item.linkId), isNull(importBatchItems.doneAt)))
    .returning({ id: importBatchItems.linkId })
  if (!closed) return
  await db
    .update(links)
    .set({ ...patch, processedAt: new Date() })
    .where(
      and(
        eq(links.id, item.linkId),
        eq(links.attempts, item.attempt),
        eq(links.status, 'processing'),
      ),
    )
  await refundImportSort(userId)
}

/** Sends waiting links to the Batch API: in groups of 100, or whatever's left at the end. */
async function submitReady(userId: string, jobId: string, allRead: boolean, jlog: Log) {
  const lost = await db
    .select()
    .from(importBatchItems)
    .where(
      and(
        eq(importBatchItems.jobId, jobId),
        isNull(importBatchItems.batchId),
        isNull(importBatchItems.doneAt),
        sql`${importBatchItems.submittedAt} < now() - ${LOST_SUBMIT_AFTER}`,
      ),
    )
  for (const item of lost) {
    await settleWithoutAi(userId, item, { status: 'failed', failReason: AI_FAILURE })
  }
  if (lost.length) jlog.warn({ links: lost.length }, 'import batch send was lost')

  const waiting = await db
    .select()
    .from(importBatchItems)
    .where(
      and(
        eq(importBatchItems.jobId, jobId),
        isNull(importBatchItems.submittedAt),
        isNull(importBatchItems.doneAt),
      ),
    )
    .orderBy(importBatchItems.createdAt)
  if (!waiting.length || (!allRead && waiting.length < BATCH_SIZE)) return

  // The kill switch, the user's AI switch or the spend ceiling may have changed since the
  // links were read: then they're saved without AI and the sorts are given back.
  const [owner] = await db
    .select({ aiEnabled: user.aiEnabled })
    .from(user)
    .where(eq(user.id, userId))
  const block = owner ? await aiBlockReason(owner, await getAppSettings(db)) : 'ai_disabled'
  if (block) {
    for (const item of waiting) {
      await settleWithoutAi(userId, item, { status: 'no_ai', aiSkipReason: block })
    }
    jlog.info({ links: waiting.length, reason: block }, 'import AI skipped')
    return
  }

  const context = await collectionContext(userId)
  for (let i = 0; i < waiting.length; i += BATCH_SIZE) {
    const slice = waiting.slice(i, i + BATCH_SIZE)
    if (!allRead && slice.length < BATCH_SIZE) break
    // Claim them first, so a crash after sending can never send them a second time.
    const claimed = await db
      .update(importBatchItems)
      .set({ submittedAt: new Date() })
      .where(
        and(
          inArray(
            importBatchItems.linkId,
            slice.map((g) => g.linkId),
          ),
          isNull(importBatchItems.submittedAt),
        ),
      )
      .returning({ linkId: importBatchItems.linkId })
    const ids = new Set(claimed.map((c) => c.linkId))
    const group = slice.filter((g) => ids.has(g.linkId))
    if (!group.length) continue
    let batchId: string
    try {
      batchId = await submitBatch(
        group.map((item) =>
          sortBatchRequest(
            item.linkId,
            item.input,
            context.list,
            context.corrections,
            item.summaryLength as SummaryLength,
          ),
        ),
      )
    } catch (err) {
      // Not sent: release the claim so the next check-in tries again.
      await db
        .update(importBatchItems)
        .set({ submittedAt: null })
        .where(inArray(importBatchItems.linkId, [...ids]))
      throw err
    }
    await saveBatchId([...ids], batchId, jlog)
    await db
      .update(importJobs)
      .set({ aiQueued: sql`${importJobs.aiQueued} + ${group.length}`, batchId })
      .where(eq(importJobs.id, jobId))
    jlog.info({ batchId, links: group.length }, 'import batch submitted')
  }
}

/** The batch is paid for now: try hard to record its id (a few retries for a DB blip). */
async function saveBatchId(linkIds: string[], batchId: string, jlog: Log) {
  for (let attempt = 1; ; attempt++) {
    try {
      await db
        .update(importBatchItems)
        .set({ batchId })
        .where(inArray(importBatchItems.linkId, linkIds))
      return
    } catch (err) {
      if (attempt >= 3) {
        jlog.error({ ...safeError(err), batchId }, 'import batch id not saved')
        throw err
      }
      await new Promise((r) => setTimeout(r, attempt * 1000))
    }
  }
}

/**
 * Files one result: the item is closed first (only one check-in can win it), so a result
 * read again after a crash is never applied, refunded or logged twice.
 */
async function applyOnce(item: BatchItem, outcome: BatchOutcome) {
  const [claimed] = await db
    .update(importBatchItems)
    .set({ doneAt: new Date() })
    .where(and(eq(importBatchItems.linkId, item.linkId), isNull(importBatchItems.doneAt)))
    .returning({ id: importBatchItems.linkId })
  if (!claimed) return false
  try {
    await applyImportResult(item, outcome)
  } catch (err) {
    // Reopen it so the next check-in tries again.
    await db
      .update(importBatchItems)
      .set({ doneAt: null })
      .where(eq(importBatchItems.linkId, item.linkId))
    throw err
  }
  return true
}

/** Reads every ended batch of this import and files its links. */
async function collectEnded(jobId: string, jlog: Log) {
  const open = await db
    .selectDistinct({ batchId: importBatchItems.batchId })
    .from(importBatchItems)
    .where(
      and(
        eq(importBatchItems.jobId, jobId),
        isNotNull(importBatchItems.batchId),
        isNull(importBatchItems.doneAt),
      ),
    )
  for (const { batchId } of open) {
    if (!batchId || !(await batchEnded(batchId))) continue
    const items = await db
      .select()
      .from(importBatchItems)
      .where(and(eq(importBatchItems.batchId, batchId), isNull(importBatchItems.doneAt)))
    const byLink = new Map<string, BatchItem>(items.map((i) => [i.linkId, i]))
    let sorted = 0
    for await (const r of await batchResults(batchId)) {
      const item = byLink.get(r.custom_id)
      if (!item) continue
      byLink.delete(item.linkId)
      const outcome = readSortResult(r.result, item.summaryLength as SummaryLength)
      if ((await applyOnce(item, outcome)) && outcome.ok) {
        sorted++
        await db
          .update(importJobs)
          .set({ aiSorted: sql`${importJobs.aiSorted} + 1` })
          .where(eq(importJobs.id, jobId))
      }
    }
    // A request with no result at all (shouldn't happen): don't wait for it forever.
    for (const item of byLink.values()) {
      await applyOnce(item, {
        ok: false,
        code: 'batch_missing',
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 },
      })
    }
    jlog.info({ batchId, sorted, missing: byLink.size }, 'import batch collected')
  }
}

/** Final totals, counted from the links themselves. */
async function finishJob(jobId: string) {
  const [c] = await db
    .select({
      saved: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where ${links.status} = 'failed'))::int`,
    })
    .from(links)
    .where(eq(links.importJobId, jobId))
  await db
    .update(importJobs)
    .set({
      status: 'done',
      saved: c?.saved ?? 0,
      failed: c?.failed ?? 0,
      finishedAt: new Date(),
    })
    .where(eq(importJobs.id, jobId))
}
