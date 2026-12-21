import 'server-only'
import { STUCK_AFTER_MS } from '@keepmint/core'
import { sql } from 'drizzle-orm'
import { db } from './db'
import { log } from './log'
import { enqueueImportCheck, enqueueLinks } from './queue'

/** Most links one sweep re-queues (the next sweep takes the rest). */
const SWEEP_LIMIT = 500

/**
 * Daily backstop (QStash already retries failed jobs): a link still `queued` or
 * `processing` 10 minutes after its last change lost its job, so it gets a new one. The
 * claim in process-link makes a duplicate harmless, and after 3 tries a link is marked
 * failed, so a link that keeps crashing can't loop. Running imports get a check-in in case
 * theirs stopped. Nothing is deleted.
 *
 * Left alone: imported links waiting for their Batch API result, and imported links queued
 * behind an import that's saving, for their first day (they're waiting their turn).
 */
export async function requeueStuck() {
  const res = await db.execute<{ id: string }>(sql`
    select l.id from links l
    where l.deleted_at is null
      and l.status in ('queued', 'processing')
      and l.updated_at < now() - ${STUCK_AFTER_MS}::int * interval '1 millisecond'
      and not exists (
        select 1 from import_batch_items i where i.link_id = l.id and i.done_at is null)
      and not exists (
        select 1 from import_jobs j where j.id = l.import_job_id and j.status = 'saving'
          and l.updated_at > now() - interval '1 day')
      and not exists (select 1 from "user" u where u.id = l.user_id and u.deleted_at is not null)
    order by l.updated_at
    limit ${SWEEP_LIMIT}`)
  const ids = res.rows.map((r) => r.id)
  // Each send on its own, so one failure doesn't stop the rest; failures are counted (the
  // next sweep tries them again, since their rows are unchanged).
  let failed = 0
  for (let i = 0; i < ids.length; i += 100) {
    if (!(await enqueueLinks(ids.slice(i, i + 100)))) failed += Math.min(100, ids.length - i)
  }
  if (ids.length) log.warn({ links: ids.length, failed }, 'stuck links re-queued')

  const running = await db.execute<{ id: string }>(
    // Only imports whose check-ins stopped (none for 30 minutes; they run every 1–10):
    // restarting one that's still checking in would start a second chain.
    sql`select id from import_jobs where status in ('saving', 'sorting')
        and coalesce(last_check_at, created_at) < now() - interval '30 minutes'`,
  )
  let importsFailed = 0
  for (const { id } of running.rows) {
    if (!(await enqueueImportCheck(id, 30))) importsFailed++
  }
  if (failed || importsFailed) log.error({ failed, importsFailed }, 'some recovery jobs not sent')
  return { links: ids.length, imports: running.rows.length, failed, importsFailed }
}
