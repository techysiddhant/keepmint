import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AllLinksRoute } from '@/components/query-routes'

export const metadata: Metadata = { title: 'All links' }

export default function AllLinksPage() {
  return (
    <Suspense>
      <AllLinksRoute />
    </Suspense>
  )
}
