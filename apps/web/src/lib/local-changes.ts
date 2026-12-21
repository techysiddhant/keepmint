'use client'

import type { SyncChange, SyncCollection, SyncLink, SyncSuggestion } from '@keepmint/core'
import type { LocalDb } from './local-db'

/** The link fields the device may change (as the sync API accepts them). */
export type LinkPatch = Extract<SyncChange, { kind: 'link.update' }>['patch']

const nowIso = () => new Date().toISOString()

/** What the server will do to a link for a patch, applied to this device's copy. */
export function applyPatch(link: SyncLink, patch: LinkPatch): SyncLink {
  const next = { ...link, ...patch }
  if (patch.readLater !== undefined) {
    next.readLaterRank = patch.readLater ? (patch.readLaterRank ?? Date.now()) : null
  }
  if (patch.readState !== undefined) {
    next.finishedAt = patch.readState === 'done' ? (link.finishedAt ?? nowIso()) : null
  }
  // Filing a link by hand answers its AI review (the server does the same).
  if (patch.collectionId !== undefined && link.status === 'needs_review') next.status = 'done'
  return next
}

export function siteOf(url: string) {
  try {
    const host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
    return host.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Shown straight away as "waiting to sync" / "reading…"; the next pull brings the server row. */
export function newLocalLink(v: {
  id: string
  url: string
  readLater: boolean
  savedAt: string
}): SyncLink {
  return {
    id: v.id,
    url: v.url,
    site: siteOf(v.url),
    title: null,
    description: null,
    imageUrl: null,
    type: 'article',
    summary: null,
    tags: [],
    collectionId: null,
    note: null,
    status: 'queued',
    aiSkipReason: null,
    aiSuggestedCollection: null,
    readLater: v.readLater,
    readLaterRank: v.readLater ? Date.now() : null,
    readState: 'unread',
    readProgress: 0,
    finishedAt: null,
    readMinutes: null,
    hasPageCopy: false,
    contentBytes: null,
    failReason: null,
    savedAt: v.savedAt,
    processedAt: null,
    updatedAt: v.savedAt,
    serverVersion: 0,
    deletedAt: null,
    pendingSync: true,
  }
}

function newLocalCollection(
  id: string,
  c: Pick<SyncCollection, 'name' | 'color' | 'description'> & { aiCreated?: boolean },
): SyncCollection {
  const at = nowIso()
  return {
    id,
    name: c.name,
    color: c.color,
    description: c.description,
    pinned: false,
    aiCreated: c.aiCreated ?? false,
    createdAt: at,
    updatedAt: at,
    serverVersion: 0,
    deletedAt: null,
  }
}

async function patchLink(db: LocalDb, id: string, fn: (l: SyncLink) => SyncLink) {
  const link = await db.links.get(id)
  if (link) await db.links.put(fn(link))
}

async function dropSuggestion(db: LocalDb, id: string): Promise<SyncSuggestion | undefined> {
  const row = await db.meta.get('suggestions')
  const list = (row?.value as SyncSuggestion[] | undefined) ?? []
  const found = list.find((s) => s.id === id)
  if (found) {
    await db.meta.put({ key: 'suggestions', value: list.filter((s) => s.id !== id) })
  }
  return found
}

/**
 * The device's own version of a change: what the server will do with it, done to the
 * local copy so the screen updates at once (and works offline). Run inside a transaction
 * on links, collections and meta. Running it twice is harmless: after a pull, changes
 * still waiting are applied again on top of the server's rows.
 */
export async function applyLocally(db: LocalDb, change: SyncChange) {
  switch (change.kind) {
    case 'link.create': {
      if (await db.links.get(change.id)) return
      await db.links.put(
        newLocalLink({
          id: change.id,
          url: change.url,
          readLater: change.readLater ?? false,
          savedAt: change.savedAt,
        }),
      )
      return
    }
    case 'link.update':
      return patchLink(db, change.id, (l) => applyPatch(l, change.patch))
    case 'link.retry':
      return patchLink(db, change.id, (l) => ({
        ...l,
        status: 'queued',
        failReason: null,
        updatedAt: nowIso(),
      }))
    case 'link.delete':
      return patchLink(db, change.id, (l) => (l.deletedAt ? l : { ...l, deletedAt: nowIso() }))
    case 'link.restore':
      return patchLink(db, change.id, (l) => ({ ...l, deletedAt: null }))
    case 'link.review':
      return patchLink(db, change.id, (l) => ({
        ...l,
        collectionId: change.collectionId,
        status: 'done',
      }))
    case 'collection.create': {
      const existing = await db.collections.get(change.id)
      if (existing && !existing.deletedAt) return
      await db.collections.put(
        newLocalCollection(change.id, {
          name: change.name,
          color: change.color ?? 'violet',
          description: change.description ?? null,
        }),
      )
      return
    }
    case 'collection.update': {
      const c = await db.collections.get(change.id)
      if (c) await db.collections.put({ ...c, ...change.patch })
      return
    }
    case 'collection.delete': {
      const c = await db.collections.get(change.id)
      if (!c) return
      if (!c.deletedAt) await db.collections.put({ ...c, deletedAt: nowIso() })
      await db.links
        .where('collectionId')
        .equals(change.id)
        .modify((l) => {
          l.collectionId = null
        })
      return
    }
    case 'collection.restore': {
      const c = await db.collections.get(change.id)
      if (c) await db.collections.put({ ...c, deletedAt: null })
      // Only links still in Unsorted go back (the server does the same).
      for (const id of change.linkIds) {
        await patchLink(db, id, (l) => (l.collectionId ? l : { ...l, collectionId: change.id }))
      }
      return
    }
    case 'suggestion.accept': {
      const s = await dropSuggestion(db, change.id)
      if (!s) return
      const existing = await db.collections.get(change.collectionId)
      if (!existing) {
        await db.collections.put(
          newLocalCollection(change.collectionId, {
            name: s.name,
            color: change.color ?? 'violet',
            description: null,
            aiCreated: true,
          }),
        )
      }
      for (const id of s.linkIds) {
        await patchLink(db, id, (l) =>
          l.collectionId
            ? l
            : {
                ...l,
                collectionId: change.collectionId,
                status: l.status === 'needs_review' ? 'done' : l.status,
              },
        )
      }
      return
    }
    case 'suggestion.dismiss':
      await dropSuggestion(db, change.id)
      return
  }
}
