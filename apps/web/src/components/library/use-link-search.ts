'use client'

import type { SyncCollection, SyncLink } from '@keepmint/core'
import { useQuery } from '@tanstack/react-query'
import MiniSearch from 'minisearch'
import { searchLinks } from '@/lib/api'
import { useLibrary, useLibraryUser, useSyncStatus } from './use-library'

type Doc = {
  id: string
  title: string
  summary: string
  description: string
  tags: string
  note: string
  site: string
  collection: string
}

/** One index per library snapshot, shared by every search box on the page. */
const indexes = new WeakMap<Record<string, SyncLink>, MiniSearch<Doc>>()

function localIndex(links: Record<string, SyncLink>, collections: Record<string, SyncCollection>) {
  let index = indexes.get(links)
  if (!index) {
    index = new MiniSearch<Doc>({
      fields: ['title', 'summary', 'description', 'tags', 'note', 'site', 'collection'],
      searchOptions: {
        boost: { title: 3, tags: 2, collection: 1.5 },
        prefix: true,
        fuzzy: 0.2,
        combineWith: 'AND',
      },
    })
    index.addAll(
      Object.values(links).map((l) => ({
        id: l.id,
        title: l.title ?? l.url,
        summary: l.summary ?? '',
        description: l.description ?? '',
        tags: l.tags.join(' '),
        note: l.note ?? '',
        site: l.site ?? '',
        collection: l.collectionId ? (collections[l.collectionId]?.name ?? '') : '',
      })),
    )
    indexes.set(links, index)
  }
  return index
}

/**
 * Link ids matching `q`, best first. Online it asks the server (full-text search over the
 * whole library); offline, or if that fails, it searches this device's copy instead.
 */
export function useLinkSearch(q: string) {
  const userId = useLibraryUser()
  const { links, collections } = useLibrary()
  const { online } = useSyncStatus()
  const server = useQuery({
    queryKey: ['search', userId, q],
    queryFn: () => searchLinks(q),
    enabled: q.length > 0 && online,
    staleTime: 10_000,
    retry: 1,
  })
  const useServer = online && !server.isError
  if (!q) return { ids: [] as string[], isPending: false, onDevice: false }
  if (useServer) {
    return { ids: server.data ?? [], isPending: server.isPending, onDevice: false }
  }
  const ids = localIndex(links, collections)
    .search(q)
    .map((r) => String(r.id))
  return { ids, isPending: false, onDevice: true }
}
