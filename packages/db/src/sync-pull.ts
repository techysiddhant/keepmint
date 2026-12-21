import {
  comparePullCursors,
  formatPullCursor,
  type PullCursor,
  parsePullCursor,
  SYNC_PULL_LIMIT,
} from '@keepmint/core'
import { and, asc, eq, lt, sql } from 'drizzle-orm'
import type { Db } from './client'
import { collections, links } from './schema'

/** One pulled row with its place in the pull order. */
export type PulledRow = {
  txid: string
  version: number
  link?: typeof links.$inferSelect
  collection?: typeof collections.$inferSelect
}

/**
 * Rows after `after` in (sync_txid, server_version) order, at most `limit + 1` (the extra one
 * tells the caller there is more). Only rows whose transaction ended before this call began:
 * everything below that horizon is final, and a transaction still running (or not started)
 * has a txid at or above it, so a write that commits late lands after the cursor, never behind.
 */
export async function pullRowsAfter(
  db: Db,
  userId: string,
  after: PullCursor,
  limit = SYNC_PULL_LIMIT,
) {
  // Taken before the reads below, so every transaction under it has ended for them too.
  const { rows } = await db.execute<{ horizon: string }>(
    sql`select pg_snapshot_xmin(pg_current_snapshot())::text as horizon`,
  )
  const horizon = rows[0]?.horizon
  if (!horizon) throw new Error('no snapshot horizon')
  const from = parsePullCursor(after)
  const window = (table: typeof links | typeof collections) =>
    and(
      eq(table.userId, userId),
      lt(table.syncTxid, sql`${horizon}::xid8`),
      from
        ? sql`(${table.syncTxid}, ${table.serverVersion}) > (${from.txid.toString()}::xid8, ${from.version.toString()}::bigint)`
        : undefined,
    )
  const [linkRows, collectionRows] = await Promise.all([
    db
      .select()
      .from(links)
      .where(window(links))
      .orderBy(asc(links.syncTxid), asc(links.serverVersion))
      .limit(limit + 1),
    db
      .select()
      .from(collections)
      .where(window(collections))
      .orderBy(asc(collections.syncTxid), asc(collections.serverVersion))
      .limit(limit + 1),
  ])
  const merged: PulledRow[] = [
    ...linkRows.map((r) => ({ txid: r.syncTxid, version: r.serverVersion, link: r })),
    ...collectionRows.map((r) => ({ txid: r.syncTxid, version: r.serverVersion, collection: r })),
  ].sort((a, b) =>
    comparePullCursors(formatPullCursor(a.txid, a.version), formatPullCursor(b.txid, b.version)),
  )
  return merged
}
