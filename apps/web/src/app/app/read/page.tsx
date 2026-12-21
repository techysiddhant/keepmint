import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ReaderRoute } from '@/components/query-routes'

export const metadata: Metadata = { title: 'Reader' }

export default function ReaderPage() {
  return (
    <Suspense>
      <ReaderRoute />
    </Suspense>
  )
}
