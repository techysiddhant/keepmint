'use client'

import type { SyncResult } from '@keepmint/core'
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useSyncExternalStore,
} from 'react'
import { toast } from 'sonner'
import { pushChanges } from '@/lib/api'
import { META_DEFAULTS } from '@/lib/local-db'
import {
  type CopiesSnapshot,
  getEngine,
  type LibrarySnapshot,
  type SyncEngine,
  type SyncStatus,
} from '@/lib/sync-engine'

/** How long a save waits for the server before saying "saved offline". */
const SAVE_WAIT_MS = 8_000

const LibraryUserContext = createContext<string | null>(null)

/** The signed-in user's id (for actions and caches outside useLibrary). */
export function useLibraryUser(): string {
  const userId = useContext(LibraryUserContext)
  if (!userId) throw new Error('useLibraryUser must be used inside <LibraryUserProvider>')
  return userId
}

/** Whose library it is (set once in the app layout); also keeps it syncing while mounted. */
export function LibraryUserProvider({ userId, children }: { userId: string; children: ReactNode }) {
  useEffect(() => getEngine(userId).start(), [userId])
  return createElement(LibraryUserContext.Provider, { value: userId }, children)
}

/** This user's sync engine (the local database and the sync loop). */
export function useEngine(): SyncEngine {
  return getEngine(useLibraryUser())
}

const noSnapshot = () => null

/** What the server renders (and the first client render matches): online, never synced. */
const SERVER_STATUS: SyncStatus = {
  online: true,
  syncing: false,
  lastSyncAt: 0,
  signedOut: false,
  failed: false,
}
const serverStatus = () => SERVER_STATUS

/** Online / syncing / last sync, for the banner, the sync pill and the panel. */
export function useSyncStatus(): SyncStatus {
  const engine = useEngine()
  return useSyncExternalStore(engine.subscribeStatus, engine.getStatus, serverStatus)
}

const NO_COPIES: CopiesSnapshot = new Map()

/** Pages saved on this device for offline reading, by link id. */
export function useOfflineCopies(): CopiesSnapshot {
  const engine = useEngine()
  return useSyncExternalStore(engine.copies.subscribe, engine.copies.get, noSnapshot) ?? NO_COPIES
}

/** A saved link's id, and whether it was already in the library. */
export type AddLinkResult = { id: string; duplicate: boolean }

const EMPTY: LibrarySnapshot = { links: {}, collections: {}, meta: META_DEFAULTS, outbox: [] }

/**
 * The library as stored on this device. Every component shares one live query on the
 * local database, so it works offline and updates the moment anything changes; the sync
 * engine keeps it in step with the server.
 */
export function useLibrary() {
  const engine = useEngine()
  const snapshot = useSyncExternalStore(engine.library.subscribe, engine.library.get, noSnapshot)
  const status = useSyncStatus()
  const data = snapshot ?? EMPTY
  const { meta } = data

  /** Saves a link (shows its own toasts for errors and duplicates); null if refused. */
  const addLink = async (
    url: string,
    { readLater = false } = {},
  ): Promise<AddLinkResult | null> => {
    const id = crypto.randomUUID()
    try {
      await engine.record([
        { kind: 'link.create', id, url, readLater, savedAt: new Date().toISOString() },
      ])
    } catch {
      toast.error('Couldn’t save that link on this device.')
      return null
    }
    const result: SyncResult | null = await engine.waitFor(id, SAVE_WAIT_MS)
    if (!result) {
      if (!engine.getStatus().online) toast('Saved offline — it’ll sync when you’re back')
      return { id, duplicate: false }
    }
    if (!result.ok) {
      toast.error(
        result.error === 'invalid_url'
          ? 'That doesn’t look like a link Keepmint can save.'
          : 'Couldn’t save that link.',
      )
      return null
    }
    if (result.duplicateOf) {
      toast('Already in your library')
      return { id: result.duplicateOf, duplicate: true }
    }
    return { id, duplicate: false }
  }

  /** Retry needs the server (the worker reads the page), so it isn't queued offline. */
  const retryLink = async (id: string) => {
    const previous = await engine.db.links.get(id)
    if (!previous) return
    await engine.db.links.put({
      ...previous,
      status: 'queued',
      failReason: null,
      updatedAt: new Date().toISOString(),
    })
    await engine.db.setMeta({ lastLocalChangeAt: Date.now() })
    try {
      const [result] = await pushChanges([{ kind: 'link.retry', id }])
      if (!result?.ok) throw new Error(`retry refused: ${result?.error ?? 'no result'}`)
    } catch {
      await engine.db.links.put(previous)
      toast.error('Couldn’t retry that link. Try again in a moment.')
    }
    void engine.sync()
  }

  return {
    links: data.links,
    collections: data.collections,
    usage: meta.usage,
    suggestions: meta.suggestions,
    /** Changes made on this device that the server doesn't have yet. */
    outbox: data.outbox,
    /** "Save pages for offline automatically" (kept on this device). */
    offlineMode: meta.offlineMode,
    /**
     * The local library is read and either a pull has finished once or one has failed
     * (offline on a new device): an empty library then really is empty.
     */
    loaded:
      snapshot !== null && (meta.pulled || !status.online || status.failed || status.signedOut),
    /** Nothing has ever been pulled to this device, and the last try failed. */
    loadError: snapshot !== null && !meta.pulled && (status.failed || status.signedOut),
    addLink,
    retryLink,
    refresh: () => engine.sync(),
  }
}
