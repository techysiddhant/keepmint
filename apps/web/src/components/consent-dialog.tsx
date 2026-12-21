'use client'

import { LEGAL_VERSION } from '@keepmint/core'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useSyncStatus } from '@/components/library/use-library'
import { openPanel, usePanel } from '@/components/offline/panel-state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

const DISMISSED_KEY = 'keepmint.consentLater'

const updatedOn = new Date(`${LEGAL_VERSION}T00:00:00Z`).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

const noSubscribe = () => () => {}

const dismissedThisVisit = () => {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === LEGAL_VERSION
  } catch {
    return false
  }
}

/**
 * Asks someone who agreed to an older version of the Terms and Privacy Policy to accept the
 * current one (recorded like the consent at sign-up). "Not now" hides it until the next visit;
 * it never shows offline, so the app keeps working there.
 */
export function ConsentDialog({ needed }: { needed: boolean }) {
  const { online } = useSyncStatus()
  if (!needed || !online) return null
  return <ConsentPrompt />
}

function ConsentPrompt() {
  const router = useRouter()
  // Read in the browser only (hidden while rendering on the server).
  const dismissed = useSyncExternalStore(noSubscribe, dismissedThisVisit, () => true)
  const panel = usePanel()
  const [busy, setBusy] = useState(false)
  // One panel at a time: this one goes first (the install offer waits for it).
  useEffect(() => {
    if (!dismissed) openPanel('consent')
  }, [dismissed])
  if (panel !== 'consent') return null

  const notNow = () => {
    try {
      sessionStorage.setItem(DISMISSED_KEY, LEGAL_VERSION)
    } catch {}
    openPanel(null)
  }

  const agree = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/account/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: LEGAL_VERSION }),
      })
      if (res.status === 409) {
        router.refresh()
        return
      }
      if (!res.ok) throw new Error(`consent ${res.status}`)
      openPanel(null)
      toast.success('Thanks — you’re all set')
      router.refresh()
    } catch {
      toast.error('Couldn’t save that. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && notNow()}>
      <DialogContent className="gap-4 sm:max-w-120">
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            We’ve updated our Terms and Privacy Policy
          </DialogTitle>
          <DialogDescription>
            Updated {updatedOn}. They now cover bookmark imports, the beta waitlist, what our admins
            can see, and how long we keep your data.
          </DialogDescription>
        </div>
        <p className="text-sm">
          Read the{' '}
          <Link
            href="/privacy"
            target="_blank"
            className="font-bold underline underline-offset-[3px]"
          >
            Privacy Policy
          </Link>{' '}
          and{' '}
          <Link
            href="/terms"
            target="_blank"
            className="font-bold underline underline-offset-[3px]"
          >
            Terms
          </Link>
          . If you don’t agree, you can export your data and close your account from Settings.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={notNow}>
            Not now
          </Button>
          <Button disabled={busy} onClick={() => void agree()}>
            {busy ? 'Saving…' : 'I agree'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
