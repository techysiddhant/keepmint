'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useLibrary, useLibraryUser } from '@/components/library/use-library'
import { openPanel, usePanel } from '@/components/offline/panel-state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { authClient } from '@/lib/auth-client'
import { clearDevice } from '@/lib/offline'

// One log-out in progress per tab, shared by the sidebar button and Settings → Account.
let loggingOut = false
const listeners = new Set<() => void>()
function setLoggingOut(v: boolean) {
  loggingOut = v
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/**
 * Log out of this device. The server ends the session first (wiping the device while the
 * session cookie still works would leave the account signed in for whoever is next), then
 * everything this account kept here goes: library, page copies, cached pages and queries.
 */
export function useLogOut() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const userId = useLibraryUser()
  const { outbox } = useLibrary()
  const busy = useSyncExternalStore(
    subscribe,
    () => loggingOut,
    () => false,
  )

  const logOut = async () => {
    // Checked on a module flag, not state: a quick second click must not start a second run.
    if (loggingOut) return
    setLoggingOut(true)
    const signedOut = await authClient
      .signOut()
      .then((r) => !r.error)
      .catch(() => false)
    if (!signedOut) {
      setLoggingOut(false)
      openPanel(null)
      toast.error('Logging out needs a connection. Try again when you’re online.')
      return
    }
    await clearDevice(userId)
    queryClient.clear()
    setLoggingOut(false)
    router.replace('/login')
    router.refresh()
  }

  /** Changes not yet on the server would be lost: ask before logging out. */
  const askLogOut = () => (outbox.length ? openPanel('logout') : void logOut())

  return { askLogOut, logOut, loggingOut: busy }
}

/** "Log out with changes waiting?" (rendered once, in the app shell). */
export function LogOutDialog() {
  const open = usePanel() === 'logout'
  const { outbox } = useLibrary()
  const { logOut, loggingOut: busy } = useLogOut()
  const n = outbox.length
  return (
    <Dialog open={open} onOpenChange={(o) => !o && openPanel(null)}>
      <DialogContent className="gap-3.5 sm:max-w-105">
        <DialogTitle className="font-display text-lg font-bold tracking-tight">
          Log out with changes waiting?
        </DialogTitle>
        <DialogDescription>
          {n} {n === 1 ? 'change hasn’t' : 'changes haven’t'} synced yet. Logging out removes your
          library from this device, so {n === 1 ? 'it' : 'they'} would be lost. Connect to the
          internet first to keep {n === 1 ? 'it' : 'them'}.
        </DialogDescription>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => openPanel(null)}>
            Stay logged in
          </Button>
          <Button
            className="bg-pink text-sticker-ink"
            disabled={busy}
            onClick={() => void logOut()}
          >
            Log out anyway
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
