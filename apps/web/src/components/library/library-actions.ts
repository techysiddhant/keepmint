'use client'

import {
  type CollectionColor,
  SYNC_PULL_LIMIT,
  type SyncChange,
  type SyncCollection,
  type SyncLink,
  type SyncSuggestion,
} from '@keepmint/core'
import { toast } from 'sonner'
import type { LinkPatch } from '@/lib/local-changes'
import type { Meta } from '@/lib/local-db'
import { useEngine } from './use-library'

export type { LinkPatch } from '@/lib/local-changes'

export type NewCollection = {
  name: string
  color: CollectionColor
  description: string | null
  aiFill: boolean
}

/** Long enough to notice and reach for Undo (Sonner's default is 4 s). */
const UNDO_MS = 8000

/** [1,2,3,4,5] by 2 → [[1,2],[3,4],[5]]; always at least one (possibly empty) chunk. */
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out.length ? out : [[]]
}

/**
 * Everything the library screens can change. Each action is applied to this device's
 * copy at once and queued for the server in the same step, so it works offline; the sync
 * engine sends it, and if the server refuses it, puts the server's version back.
 */
export function useLibraryActions() {
  const engine = useEngine()
  const { db } = engine

  /** Resolves true once the change is safely on this device. */
  const run = async (changes: SyncChange[], errorMessage: string, meta?: Partial<Meta>) => {
    try {
      await engine.record(changes, meta)
      return true
    } catch {
      toast.error(errorMessage)
      return false
    }
  }

  const liveLinks = async (ids: string[]) =>
    (await db.links.bulkGet(ids)).filter((l): l is SyncLink => Boolean(l && !l.deletedAt))

  const updateLinks = (
    ids: string[],
    patch: LinkPatch,
    errorMessage = 'Couldn’t save that change.',
  ) => {
    // Adding to Read later puts it at the end of the queue. The rank is chosen here and sent
    // with the change, so this device and the server agree (and replaying the change later
    // doesn't move it).
    const withRank: LinkPatch =
      patch.readLater && patch.readLaterRank === undefined
        ? { ...patch, readLaterRank: Date.now() }
        : patch
    return run(
      ids.map((id) => ({ kind: 'link.update', id, patch: withRank })),
      errorMessage,
    )
  }

  const restoreLinks = (saved: SyncLink[]) =>
    run(
      saved.map((l) => ({ kind: 'link.restore', id: l.id })),
      'Couldn’t restore that.',
    )

  const deleteLinks = async (ids: string[]) => {
    const saved = await liveLinks(ids)
    const ok = await run(
      ids.map((id) => ({ kind: 'link.delete', id })),
      'Couldn’t delete that.',
    )
    if (ok) {
      toast(ids.length === 1 ? 'Link deleted' : `${ids.length} links deleted`, {
        duration: UNDO_MS,
        action: { label: 'Undo', onClick: () => void restoreLinks(saved) },
      })
    }
    return ok
  }

  const createCollection = async (c: NewCollection) => {
    const id = crypto.randomUUID()
    const ok = await run(
      [{ kind: 'collection.create', id, ...c }],
      'Couldn’t create that collection.',
      // "Let AI fill it" moves links in a few seconds later: watch for it.
      c.aiFill ? { expectChangesUntil: Date.now() + 30_000 } : undefined,
    )
    return ok ? id : null
  }

  const updateCollection = (
    id: string,
    patch: Partial<Pick<SyncCollection, 'name' | 'color' | 'pinned' | 'description'>>,
  ) => run([{ kind: 'collection.update', id, patch }], 'Couldn’t save that change.')

  const restoreCollection = (collection: SyncCollection, linkIds: string[]) =>
    run(
      // One restore per 500 links (the most one change may carry); the server accepts
      // repeats of the same restore, so a big collection comes back in one go.
      chunk(linkIds, SYNC_PULL_LIMIT).map((ids) => ({
        kind: 'collection.restore',
        id: collection.id,
        linkIds: ids,
      })),
      'Couldn’t restore that collection.',
    )

  const deleteCollection = async (id: string) => {
    const collection = await db.collections.get(id)
    if (!collection || collection.deletedAt) return false
    const linkIds = (await db.links.where('collectionId').equals(id).toArray())
      .filter((l) => !l.deletedAt)
      .map((l) => l.id)
    const ok = await run([{ kind: 'collection.delete', id }], 'Couldn’t delete that collection.')
    if (ok) {
      toast(`Deleted “${collection.name}”`, {
        description: linkIds.length ? 'Its links moved to Unsorted.' : undefined,
        duration: UNDO_MS,
        action: { label: 'Undo', onClick: () => void restoreCollection(collection, linkIds) },
      })
    }
    return ok
  }

  /** AI review: file the link where the user chose (a new collection is created first). */
  const reviewLink = (
    linkId: string,
    choice: { collectionId: string | null } | { newName: string; color: CollectionColor },
  ) => {
    const changes: SyncChange[] = []
    let collectionId: string | null
    if ('newName' in choice) {
      collectionId = crypto.randomUUID()
      changes.push({
        kind: 'collection.create',
        id: collectionId,
        name: choice.newName,
        color: choice.color,
      })
    } else {
      collectionId = choice.collectionId
    }
    changes.push({ kind: 'link.review', id: linkId, collectionId })
    return run(changes, 'Couldn’t file that link.')
  }

  const acceptSuggestion = async (s: SyncSuggestion, color: CollectionColor) => {
    // A collection with this name may exist already: the server fills that one instead.
    const existing = (await db.collections.toArray()).find(
      (c) => !c.deletedAt && c.name.toLowerCase() === s.name.toLowerCase(),
    )
    return run(
      [
        {
          kind: 'suggestion.accept',
          id: s.id,
          collectionId: existing?.id ?? crypto.randomUUID(),
          color,
        },
      ],
      'Couldn’t create that collection.',
    )
  }

  const dismissSuggestion = (id: string) =>
    run([{ kind: 'suggestion.dismiss', id }], 'Couldn’t dismiss that.')

  /** Read later "Move to top": a rank below everything else in the queue. */
  const moveToTop = async (id: string) => {
    const ranks = (await db.links.toArray()).flatMap((l) =>
      l.readLater && !l.deletedAt && l.readLaterRank !== null ? [l.readLaterRank] : [],
    )
    const top = ranks.length ? Math.min(...ranks) - 1 : Date.now()
    return updateLinks([id], { readLaterRank: top }, 'Couldn’t move that.')
  }

  /** Mark as done (or back to unread) with an Undo that restores the previous state. */
  const setDone = async (ids: string[], done: boolean) => {
    const before = (await liveLinks(ids)).map((l) => ({
      id: l.id,
      readState: l.readState,
      readProgress: l.readProgress,
    }))
    // Back to the queue means starting over: an unread link has no reading progress.
    const ok = await updateLinks(
      ids,
      done ? { readState: 'done' } : { readState: 'unread', readProgress: 0 },
    )
    if (ok && done) {
      toast(ids.length === 1 ? 'Marked as done' : `${ids.length} marked as read`, {
        duration: UNDO_MS,
        action: {
          label: 'Undo',
          onClick: () =>
            void run(
              before.map((b) => ({
                kind: 'link.update',
                id: b.id,
                patch: { readState: b.readState, readProgress: b.readProgress },
              })),
              'Couldn’t undo that.',
            ),
        },
      })
    }
    return ok
  }

  return {
    updateLinks,
    deleteLinks,
    restoreLinks,
    createCollection,
    updateCollection,
    deleteCollection,
    reviewLink,
    acceptSuggestion,
    dismissSuggestion,
    moveToTop,
    setDone,
  }
}
