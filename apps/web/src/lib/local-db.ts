'use client'

import type {
  AiUsage,
  PullCursor,
  SyncChange,
  SyncCollection,
  SyncLink,
  SyncSuggestion,
} from '@keepmint/core'
import Dexie, { type Table } from 'dexie'

/** A change made on this device, kept until the server has it. */
export type OutboxEntry = {
  seq?: number
  /** The link or collection the change is about. */
  entityId: string
  change: SyncChange
  createdAt: number
  /** Made with no connection: counted in "Back online — N links synced". */
  offline?: boolean
}

/**
 * A page saved on this device for offline reading (size and date only; the text is in
 * `pageText`, so listing copies never loads every page into memory).
 */
export type PageCopy = {
  linkId: string
  /** 0: the server had no readable copy at `savedAt` (asked again later). */
  bytes: number
  savedAt: number
}

export type PageText = { linkId: string; paragraphs: string[] }

/** "Save pages for offline automatically". */
export const OFFLINE_MODES = ['all', 'later', 'off'] as const
export type OfflineMode = (typeof OFFLINE_MODES)[number]

export type Meta = {
  /** Where the next pull starts (see PullCursor); '' pulls everything. */
  pullCursor: PullCursor
  /** A pull has finished at least once, so an empty library really is empty. */
  pulled: boolean
  lastSyncAt: number
  usage: AiUsage | null
  suggestions: SyncSuggestion[]
  /** Last save or retry on this device: drives the faster polling. */
  lastLocalChangeAt: number
  /** Poll fast until then: the worker is about to change things (e.g. "Let AI fill it"). */
  expectChangesUntil: number
  offlineMode: OfflineMode
  /** "Clear offline copies": links saved before this download only when opened. */
  copiesClearedAt: number
  /** navigator.storage.persist() has been asked once. */
  persistAsked: boolean
}

export const META_DEFAULTS: Meta = {
  pullCursor: '',
  pulled: false,
  lastSyncAt: 0,
  usage: null,
  suggestions: [],
  lastLocalChangeAt: 0,
  expectChangesUntil: 0,
  offlineMode: 'all',
  copiesClearedAt: 0,
  persistAsked: false,
}

const META_KEYS = Object.keys(META_DEFAULTS) as (keyof Meta)[]
/** Everything the library screens show; not `lastSyncAt` (see getMeta). */
export const LIBRARY_META_KEYS = META_KEYS.filter((k) => k !== 'lastSyncAt')

type MetaRow = { key: keyof Meta; value: unknown }

/**
 * This device's copy of one user's library. Each account gets its own database, so a
 * second person signing in on the same browser never sees the first one's links.
 * Deleted rows are kept (with deletedAt), the same as on the server, so Undo works offline.
 */
export class LocalDb extends Dexie {
  links!: Table<SyncLink, string>
  collections!: Table<SyncCollection, string>
  outbox!: Table<OutboxEntry, number>
  pageCopies!: Table<PageCopy, string>
  pageText!: Table<PageText, string>
  meta!: Table<MetaRow, string>

  constructor(userId: string) {
    super(localDbName(userId))
    this.version(1).stores({
      // (Booleans can't be IndexedDB keys, so readLater isn't indexed.)
      links: 'id, collectionId, status, savedAt',
      collections: 'id',
      outbox: '++seq, entityId',
      pageCopies: 'linkId',
      pageText: 'linkId',
      meta: 'key',
    })
  }

  /**
   * The settings and sync state. `keys` limits what's read: a live query only re-runs
   * when one of the rows it read changes, so the library leaves out `lastSyncAt` (written
   * on every sync) and doesn't re-render each time a sync finds nothing new.
   */
  async getMeta(keys: (keyof Meta)[] = META_KEYS): Promise<Meta> {
    const rows = await this.meta.bulkGet(keys)
    const meta = { ...META_DEFAULTS }
    for (const r of rows) if (r) (meta as Record<string, unknown>)[r.key] = r.value
    return meta
  }

  setMeta(patch: Partial<Meta>) {
    return this.meta.bulkPut(
      Object.entries(patch).map(([key, value]) => ({ key: key as keyof Meta, value })),
    )
  }
}

export const localDbName = (userId: string) => `keepmint-${userId}`

const open = new Map<string, LocalDb>()

/** The (one per tab) database for this user. */
export function localDb(userId: string): LocalDb {
  let db = open.get(userId)
  if (!db) {
    db = new LocalDb(userId)
    open.set(userId, db)
  }
  return db
}

/** Log out: remove this account's library, outbox and page copies from the device. */
export async function deleteLocalDb(userId: string) {
  const db = open.get(userId)
  open.delete(userId)
  db?.close()
  await Dexie.delete(localDbName(userId))
}
