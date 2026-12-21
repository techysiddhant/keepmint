'use client'

import {
  isLinkBusy,
  isLinkStuck,
  type PageContentResponse,
  STUCK_AFTER_MS,
  SYNC_PUSH_LIMIT,
  type SyncChange,
  type SyncCollection,
  type SyncLink,
  type SyncResult,
} from '@keepmint/core'
import { liveQuery, type Subscription } from 'dexie'
import { toast } from 'sonner'
import { ApiError, getPageContent, pullChanges, pushChanges } from './api'
import { applyLocally } from './local-changes'
import {
  LIBRARY_META_KEYS,
  type LocalDb,
  localDb,
  type Meta,
  type OutboxEntry,
  type PageCopy,
} from './local-db'

/** Rows newer than the cursor can commit slightly out of order; re-read a few. */
const PULL_OVERLAP = 50
const POLL_MS = 15_000
/** Right after a save, poll faster so the summary shows up within seconds. */
const FAST_POLL_MS = 3_000
const FAST_POLL_FOR_MS = 60_000
/** Server unreachable although the browser says online: try again after this long. */
const UNREACHABLE_RETRY_MS = 30_000
/** A page the server had no copy of is asked for again after a day. */
const MISSING_COPY_RECHECK_MS = 24 * 60 * 60 * 1000
const KICK_DELAY_MS = 300

const REFUSED_MESSAGE: Record<string, string> = {
  name_taken: 'You already have a collection with that name.',
  already_saved: 'That link is already back in your library.',
  not_found: 'That item no longer exists.',
  invalid_url: 'That doesn’t look like a link Keepmint can save.',
}

export type SyncStatus = {
  /** The browser is online and the server answered the last time we asked. */
  online: boolean
  syncing: boolean
  lastSyncAt: number
  /** The session ended: changes wait on this device until the user logs in again. */
  signedOut: boolean
  /** The last sync failed for another reason (the server had an error). */
  failed: boolean
}

export type LibrarySnapshot = {
  links: Record<string, SyncLink>
  collections: Record<string, SyncCollection>
  meta: Meta
  /** Changes made here the server doesn't have yet. */
  outbox: OutboxEntry[]
}

/** Pages saved on this device (kept apart so a download doesn't re-render the library). */
export type CopiesSnapshot = Map<string, PageCopy>

/** A tiny store a liveQuery feeds, for useSyncExternalStore. */
class LiveStore<T> {
  value: T | null = null
  private listeners = new Set<() => void>()
  private sub: Subscription | null = null
  constructor(private query: () => Promise<T>) {}
  open() {
    this.sub = liveQuery(this.query).subscribe({
      next: (v) => {
        this.value = v
        for (const l of this.listeners) l()
      },
      error: () => {},
    })
  }
  close() {
    this.sub?.unsubscribe()
    this.sub = null
  }
  get = () => this.value
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** One per signed-in user per tab: keeps the local database and the server in step. */
/**
 * An imported link long past its read, waiting for the Batch API (that can take hours).
 * It doesn't keep the library polling: the import watcher syncs when results come in.
 */
function waitingForImportBatch(l: SyncLink, now: number) {
  return (
    l.imported === true &&
    l.status === 'processing' &&
    now - new Date(l.updatedAt).getTime() > STUCK_AFTER_MS
  )
}

export class SyncEngine {
  readonly db: LocalDb
  private status: SyncStatus
  private statusListeners = new Set<() => void>()
  readonly library: LiveStore<LibrarySnapshot>
  readonly copies: LiveStore<CopiesSnapshot>
  private running: Promise<void> | null = null
  private again = false
  private repull = false
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private kickTimer: ReturnType<typeof setTimeout> | undefined
  private started = 0
  private unreachable = false
  private downloading = false
  /** Results for changes someone is waiting on (addLink), by change id. */
  private waiters = new Map<string, (r: SyncResult | null) => void>()
  /** Changes whose refusal the caller reports itself. */
  private quiet = new Set<string>()

  constructor(readonly userId: string) {
    this.db = localDb(userId)
    this.library = new LiveStore(() => this.readLibrary())
    this.copies = new LiveStore(async () => {
      const rows = await this.db.pageCopies.toArray()
      return new Map(rows.filter((c) => c.bytes > 0).map((c) => [c.linkId, c]))
    })
    this.status = {
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
      syncing: false,
      lastSyncAt: 0,
      signedOut: false,
      failed: false,
    }
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  /** Called by every mounted library provider; the last one to leave stops it. */
  start() {
    this.started++
    if (this.started > 1) return () => this.stop()
    this.library.open()
    this.copies.open()
    window.addEventListener('online', this.onOnline)
    window.addEventListener('offline', this.onOffline)
    window.addEventListener('focus', this.onFocus)
    document.addEventListener('visibilitychange', this.onFocus)
    void this.askPersist()
    void this.db.getMeta(['lastSyncAt']).then((m) => {
      if (!this.status.lastSyncAt) this.setStatus({ lastSyncAt: m.lastSyncAt })
    })
    void this.sync()
    return () => this.stop()
  }

  private stop() {
    this.started--
    if (this.started > 0) return
    this.library.close()
    this.copies.close()
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('offline', this.onOffline)
    window.removeEventListener('focus', this.onFocus)
    document.removeEventListener('visibilitychange', this.onFocus)
    clearTimeout(this.pollTimer)
    clearTimeout(this.kickTimer)
  }

  /** Log out: stop for good (the database is about to be deleted). */
  shutdown() {
    this.started = 1
    this.stop()
    engines.delete(this.userId)
  }

  private onOnline = () => {
    this.unreachable = false
    this.setStatus({ online: true })
    void this.sync()
  }

  private onOffline = () => this.setStatus({ online: false })

  private onFocus = () => {
    if (document.visibilityState === 'visible') void this.sync()
  }

  private isOnline() {
    return navigator.onLine && !this.unreachable
  }

  // ── status and library stores (for useSyncExternalStore) ───────────────────

  getStatus = () => this.status
  subscribeStatus = (listener: () => void) => {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }
  private setStatus(patch: Partial<SyncStatus>) {
    const next = { ...this.status, ...patch }
    if ((Object.keys(patch) as (keyof SyncStatus)[]).every((k) => next[k] === this.status[k])) {
      return
    }
    this.status = next
    for (const l of this.statusListeners) l()
  }

  private async readLibrary(): Promise<LibrarySnapshot> {
    const [links, collections, meta, outbox] = await Promise.all([
      this.db.links.toArray(),
      this.db.collections.toArray(),
      this.db.getMeta(LIBRARY_META_KEYS),
      this.db.outbox.orderBy('seq').toArray(),
    ])
    return {
      links: Object.fromEntries(links.filter((l) => !l.deletedAt).map((l) => [l.id, l])),
      collections: Object.fromEntries(
        collections.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
      ),
      meta,
      outbox,
    }
  }

  // ── writing ──────────────────────────────────────────────────────────────

  /**
   * Records changes on this device: applied to the local copy and queued for the server
   * in one transaction, so a change is never shown without also being on its way.
   */
  async record(changes: SyncChange[], meta: Partial<Meta> = {}) {
    const { db } = this
    const offline = !this.isOnline()
    await db.transaction('rw', [db.links, db.collections, db.meta, db.outbox], async () => {
      for (const change of changes) {
        await applyLocally(db, change)
        await db.outbox.add({
          entityId: change.id,
          change,
          createdAt: Date.now(),
          offline,
        })
      }
      await db.setMeta({ lastLocalChangeAt: Date.now(), ...meta })
    })
    this.kick()
  }

  /**
   * Waits (up to `ms`) for the server's answer to a recorded change. Resolves null when
   * the device is offline or the answer doesn't come in time; the change stays queued.
   * The caller reports a refusal itself.
   */
  waitFor(changeId: string, ms: number): Promise<SyncResult | null> {
    if (!this.isOnline()) return Promise.resolve(null)
    this.quiet.add(changeId)
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.waiters.get(changeId)?.(null), ms)
      this.waiters.set(changeId, (r) => {
        clearTimeout(timer)
        this.waiters.delete(changeId)
        // No answer yet: the caller has moved on, so a later refusal is reported here.
        if (!r) this.quiet.delete(changeId)
        resolve(r)
      })
    })
  }

  /** Sync soon (batches several quick changes into one push). */
  kick() {
    clearTimeout(this.kickTimer)
    this.kickTimer = setTimeout(() => void this.sync(), KICK_DELAY_MS)
  }

  // ── syncing ──────────────────────────────────────────────────────────────

  /** Push what's waiting, then pull what changed. Only one runs at a time, in all tabs. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.withLock(() => this.cycle()).finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        void this.sync()
      } else {
        void this.schedulePoll()
      }
    })
    return this.running
  }

  private async withLock(fn: () => Promise<void>) {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(`keepmint-sync-${this.userId}`, fn)
    } else {
      await fn()
    }
  }

  private async cycle() {
    if (!navigator.onLine) {
      this.setStatus({ online: false })
      this.resolveWaiters()
      return
    }
    this.setStatus({ syncing: true })
    try {
      const pushed = await this.push()
      await this.pull()
      this.unreachable = false
      this.setStatus({
        online: true,
        lastSyncAt: Date.now(),
        signedOut: false,
        failed: false,
      })
      if (pushed.offlineCreates) {
        const n = pushed.offlineCreates
        toast.success(`Back online — ${n} ${n === 1 ? 'link' : 'links'} synced`)
      }
      void this.downloadCopies()
    } catch (err) {
      this.resolveWaiters()
      if (err instanceof ApiError && err.status === 401) {
        this.setStatus({ signedOut: true, failed: false })
      } else if (err instanceof ApiError) {
        this.setStatus({ failed: true })
      } else {
        // fetch itself failed: no route to the server even though the browser is "online".
        this.unreachable = true
        this.setStatus({ online: false })
      }
    } finally {
      // Waiters whose change wasn't in this push stay: the next sync (or their timeout) answers.
      this.setStatus({ syncing: false })
    }
  }

  /** Anyone still waiting gets "no answer yet"; their changes stay queued. */
  private resolveWaiters() {
    for (const resolve of [...this.waiters.values()]) resolve(null)
  }

  /** Sends the outbox in order; how many links saved offline it delivered. */
  private async push(): Promise<{ offlineCreates: number }> {
    const { db } = this
    let offlineCreates = 0
    for (;;) {
      const entries = await db.outbox.orderBy('seq').limit(SYNC_PUSH_LIMIT).toArray()
      if (!entries.length) return { offlineCreates }
      let results: SyncResult[]
      let batch = entries
      try {
        results = await pushChanges(batch.map((e) => e.change))
      } catch (err) {
        // The server refused the whole batch as malformed: find the bad change by sending
        // them one at a time, and drop just that one.
        if (!(err instanceof ApiError) || err.status !== 400) throw err
        batch = entries.slice(0, 1)
        try {
          results = await pushChanges(batch.map((e) => e.change))
        } catch (err2) {
          if (!(err2 instanceof ApiError) || err2.status !== 400) throw err2
          await this.refuse(batch[0] as OutboxEntry, 'Couldn’t save a change.')
          continue
        }
      }
      for (const [i, entry] of batch.entries()) {
        const result = results[i]
        if (!result) continue
        if (result.ok) {
          await this.accepted(entry, result)
          // A duplicate isn't a new link: it gets its own "Already in your library" toast.
          if (entry.change.kind === 'link.create' && entry.offline && !result.duplicateOf) {
            offlineCreates++
          }
        } else {
          await this.refuse(entry, REFUSED_MESSAGE[result.error] ?? 'Couldn’t save a change.')
        }
        const change = entry.change
        this.waiters.get(change.id)?.(result)
        this.quiet.delete(change.id)
      }
    }
  }

  private async accepted(entry: OutboxEntry, result: Extract<SyncResult, { ok: true }>) {
    const { db } = this
    await db.transaction('rw', [db.links, db.outbox], async () => {
      if (entry.seq !== undefined) await db.outbox.delete(entry.seq)
      if (entry.change.kind !== 'link.create') return
      if (result.duplicateOf) {
        // Already in the library under another id: this device's copy never reached the
        // server, so it (and anything queued for it) simply goes.
        await db.links.delete(entry.change.id)
        await db.outbox.where('entityId').equals(entry.change.id).delete()
      } else {
        await db.links.update(entry.change.id, { pendingSync: false })
      }
    })
    // Saved offline (or nobody waited long enough): say why it disappeared from the list.
    const { change } = entry
    if (change.kind === 'link.create' && result.duplicateOf && !this.quiet.has(change.id)) {
      toast('Already in your library', { description: change.url })
    }
  }

  /** The server said no: undo it here by reloading the server's copy of everything. */
  private async refuse(entry: OutboxEntry, message: string) {
    const { db } = this
    const { change } = entry
    await db.transaction('rw', [db.links, db.collections, db.outbox], async () => {
      if (entry.seq !== undefined) await db.outbox.delete(entry.seq)
      // A row that only ever existed here goes, with anything else queued for it. Accepting
      // a suggestion creates its collection here too (unless one by that name existed).
      const created =
        change.kind === 'link.create'
          ? { table: db.links, id: change.id }
          : change.kind === 'collection.create'
            ? { table: db.collections, id: change.id }
            : change.kind === 'suggestion.accept'
              ? { table: db.collections, id: change.collectionId }
              : null
      if (created) {
        const exists = await created.table.get(created.id)
        if (exists && exists.serverVersion === 0) {
          await created.table.delete(created.id)
          // Everything queued for it goes too, including links being filed into it; the
          // full re-read below brings back the server's version of those links.
          await db.outbox.filter((e) => refersTo(e.change, created.id)).delete()
        }
      }
    })
    this.repull = true
    if (!this.quiet.has(change.id)) toast.error(message)
  }

  private async pull() {
    const { db } = this
    const meta = await db.getMeta()
    // After a refusal, read everything again so the device matches the server.
    const full = this.repull
    let cursor = full ? 0 : meta.cursor
    this.repull = false
    const links: SyncLink[] = []
    const collections: SyncCollection[] = []
    let usage = meta.usage
    let suggestions = meta.suggestions
    let more = true
    while (more) {
      const page = await pullChanges(Math.max(0, cursor - PULL_OVERLAP))
      const previous = cursor
      cursor = Math.max(previous, page.cursor)
      // Only page on while the cursor actually moves forward, so a bad page can't loop.
      more = page.hasMore && page.cursor > previous
      links.push(...page.links)
      collections.push(...page.collections)
      usage = page.usage
      suggestions = page.suggestions
    }

    await db.transaction('rw', [db.links, db.collections, db.meta, db.outbox], async () => {
      // Only rows that really changed are written (the overlap re-reads some every time),
      // so a sync that finds nothing new doesn't make every screen re-render.
      const newer = <T extends { serverVersion: number }>(rows: T[], have: (T | undefined)[]) =>
        rows.filter((r, i) => {
          const old = have[i] as (T & { pendingSync?: boolean }) | undefined
          // A full re-read after a refusal writes every row: the refused change was only
          // ever made here, so the server's row has the same version as before it.
          return full || !old || old.serverVersion !== r.serverVersion || old.pendingSync
        })
      const changedLinks = newer(links, await db.links.bulkGet(links.map((l) => l.id)))
      const changedCollections = newer(
        collections,
        await db.collections.bulkGet(collections.map((c) => c.id)),
      )
      if (changedLinks.length) await db.links.bulkPut(changedLinks)
      if (changedCollections.length) await db.collections.bulkPut(changedCollections)

      const next: Partial<Meta> = { lastSyncAt: Date.now() }
      const nextCursor = Math.max(cursor, meta.cursor)
      if (nextCursor !== meta.cursor) next.cursor = nextCursor
      if (!meta.pulled) next.pulled = true
      if (JSON.stringify(usage) !== JSON.stringify(meta.usage)) next.usage = usage
      if (JSON.stringify(suggestions) !== JSON.stringify(meta.suggestions)) {
        next.suggestions = suggestions
      }
      await db.setMeta(next)

      // Changes made while this sync ran aren't on the server yet: keep them on top of
      // the server's rows just written (rows left alone already have them).
      if (changedLinks.length || changedCollections.length || next.suggestions) {
        for (const entry of await db.outbox.orderBy('seq').toArray()) {
          await applyLocally(db, entry.change)
        }
      }
    })
  }

  /** Poll only while the worker still has links to read (stuck ones won't change on their own). */
  private async schedulePoll() {
    clearTimeout(this.pollTimer)
    // Signed out: nothing will work until the user logs in again (a new page load).
    if (this.started === 0 || this.status.signedOut) return
    let delay: number | null = null
    if (navigator.onLine && this.unreachable) {
      delay = UNREACHABLE_RETRY_MS
    } else if (this.isOnline()) {
      const meta = await this.db.getMeta()
      const now = Date.now()
      const busy = await this.db.links
        .where('status')
        .anyOf('queued', 'processing')
        .filter(
          (l) =>
            !l.deletedAt && isLinkBusy(l) && !isLinkStuck(l, now) && !waitingForImportBatch(l, now),
        )
        .count()
      if (now < meta.expectChangesUntil) delay = FAST_POLL_MS
      else if (busy) {
        delay = now - meta.lastLocalChangeAt < FAST_POLL_FOR_MS ? FAST_POLL_MS : POLL_MS
      } else if ((await this.db.outbox.count()) > 0) delay = POLL_MS
    }
    if (delay !== null) this.pollTimer = setTimeout(() => void this.sync(), delay)
  }

  // ── offline page copies ──────────────────────────────────────────────────

  private async askPersist() {
    const meta = await this.db.getMeta()
    if (meta.persistAsked || !navigator.storage?.persist) return
    await this.db.setMeta({ persistAsked: true })
    // Asks the browser not to clear this site's storage when space runs low.
    await navigator.storage.persist().catch(() => false)
  }

  /** The page text saved on this device, or null. */
  async localCopy(linkId: string): Promise<string[] | null> {
    return (await this.db.pageText.get(linkId))?.paragraphs ?? null
  }

  /** Fetches a link's page text and keeps it on this device. */
  async saveCopy(linkId: string): Promise<PageContentResponse> {
    const res = await getPageContent(linkId)
    const { db } = this
    await db.transaction('rw', [db.links, db.pageCopies, db.pageText], async () => {
      // A link deleted on this device meanwhile isn't kept for offline.
      const link = await db.links.get(linkId)
      if (!link || link.deletedAt) return
      const bytes = res.paragraphs ? new Blob(res.paragraphs).size : 0
      await db.pageCopies.put({ linkId, bytes, savedAt: Date.now() })
      if (res.paragraphs) await db.pageText.put({ linkId, paragraphs: res.paragraphs })
    })
    return res
  }

  /** Settings → Clear offline copies. Links stay; pages download again when opened. */
  async clearCopies() {
    const { db } = this
    await db.transaction('rw', [db.pageCopies, db.pageText, db.meta], async () => {
      await db.pageCopies.clear()
      await db.pageText.clear()
      await db.setMeta({ copiesClearedAt: Date.now() })
    })
  }

  /** Download page copies the "Save pages for offline" setting asks for, one at a time. */
  private async downloadCopies() {
    if (this.downloading) return
    this.downloading = true
    try {
      const meta = await this.db.getMeta()
      if (meta.offlineMode === 'off') return
      const now = Date.now()
      const have = new Map((await this.db.pageCopies.toArray()).map((c) => [c.linkId, c]))
      const wanted = (await this.db.links.toArray())
        .filter((l) => {
          if (!l.hasPageCopy || l.deletedAt) return false
          if (meta.offlineMode === 'later' && !l.readLater) return false
          if (Date.parse(l.savedAt) < meta.copiesClearedAt) return false
          const copy = have.get(l.id)
          // Missing on the server last time: ask again after a day.
          return !copy || (copy.bytes === 0 && copy.savedAt < now - MISSING_COPY_RECHECK_MS)
        })
        // Read later first: that's what people reach for on a plane.
        .sort((a, b) => Number(b.readLater) - Number(a.readLater))
      for (const link of wanted) {
        if (this.started === 0 || !this.isOnline()) return
        if ((await this.db.getMeta()).offlineMode === 'off') return
        await this.saveCopy(link.id).catch(() => null)
      }
    } finally {
      this.downloading = false
    }
  }

  /** The setting changed: start (or stop) downloading. */
  copiesSettingChanged() {
    void this.downloadCopies()
  }
}

/** Whether a queued change is about this row, or files links into it. */
function refersTo(change: SyncChange, id: string) {
  if (change.id === id) return true
  switch (change.kind) {
    case 'link.update':
      return change.patch.collectionId === id
    case 'link.review':
    case 'suggestion.accept':
      return change.collectionId === id
    default:
      return false
  }
}

const engines = new Map<string, SyncEngine>()
let serverEngine: SyncEngine | undefined

export function getEngine(userId: string): SyncEngine {
  // Server rendering only reads the (empty) snapshots; never keep one per user there.
  if (typeof window === 'undefined') {
    serverEngine ??= new SyncEngine('server-render')
    return serverEngine
  }
  let engine = engines.get(userId)
  if (!engine) {
    engine = new SyncEngine(userId)
    engines.set(userId, engine)
  }
  return engine
}
