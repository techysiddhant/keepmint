'use client'

import { isUuid } from '@keepmint/core'
import { useSearchParams } from 'next/navigation'
import { CollectionView } from '@/components/collections/collection-view'
import { AllLinksView } from '@/components/library/all-links-view'
import { Reader } from '@/components/read-later/reader'

/*
 * Pages that take their id or search from the query string, read here in the browser.
 * The service worker keeps one copy of each page for offline use, so the page itself must
 * not depend on the id: /app/read?id=… then opens offline for any link, even one never
 * opened before.
 */

const NO_ID = '00000000-0000-0000-0000-000000000000'
const idParam = (v: string | null) => (v && isUuid(v) ? v : NO_ID)

export function ReaderRoute() {
  const id = idParam(useSearchParams().get('id'))
  return <Reader key={id} id={id} />
}

export function CollectionRoute() {
  const id = idParam(useSearchParams().get('id'))
  return <CollectionView key={id} id={id} />
}

export function AllLinksRoute() {
  const params = useSearchParams()
  return (
    <AllLinksView
      query={params.get('q')?.slice(0, 200) ?? ''}
      openId={params.get('open')?.slice(0, 36) ?? null}
    />
  )
}
