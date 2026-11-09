import { WifiOffIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { LogoMark } from '@/components/logo'
import { buttonVariants } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Offline' }

/** Shown by the service worker for a page that isn't saved on this device. */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <LogoMark className="size-11 rounded-xl" />
      <span
        aria-hidden
        className="flex size-14 items-center justify-center rounded-2xl border-2 border-border bg-sky text-sticker-ink"
      >
        <WifiOffIcon className="size-6" strokeWidth={2.4} />
      </span>
      <h1 className="font-display text-2xl font-extrabold tracking-tight">You’re offline</h1>
      <p className="max-w-95 text-muted-foreground">
        This page isn’t saved on this device yet. Your library still opens: everything you’ve saved
        is here.
      </p>
      <Link href="/app" className={buttonVariants({ size: 'lg' })}>
        Open my library
      </Link>
    </main>
  )
}
