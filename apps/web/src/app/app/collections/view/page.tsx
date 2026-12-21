import type { Metadata } from 'next'
import { Suspense } from 'react'
import { CollectionRoute } from '@/components/query-routes'

export const metadata: Metadata = { title: 'Collection' }

export default function CollectionPage() {
  return (
    <Suspense>
      <CollectionRoute />
    </Suspense>
  )
}
