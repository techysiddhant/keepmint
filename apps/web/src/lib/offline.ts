'use client'

import { useSyncExternalStore } from 'react'
import { deleteLocalDb } from './local-db'
import { getEngine } from './sync-engine'

/** Must match APP_PAGES_CACHE in sw.ts. */
const APP_PAGES_CACHE = 'keepmint-app-pages'

/** Every app screen, cached up front so each one opens offline, even if never visited. */
const APP_PAGES = [
  '/app',
  '/app/links',
  '/app/collections',
  '/app/collections/view',
  '/app/read-later',
  '/app/read',
  '/app/settings',
]

/** Ask the service worker to keep a copy of every app screen (after sign-in, online). */
export async function warmAppPages() {
  if (!('serviceWorker' in navigator) || !navigator.onLine) return
  const registration = await navigator.serviceWorker.ready
  registration.active?.postMessage({ type: 'CACHE_URLS', payload: { urlsToCache: APP_PAGES } })
}

/**
 * Log out: everything this account kept on the device goes — the library, changes not yet
 * synced, page copies and the cached app pages (which carry the account's name). Nothing
 * on the server is touched.
 */
export async function clearDevice(userId: string) {
  getEngine(userId).shutdown()
  await Promise.allSettled([
    deleteLocalDb(userId),
    'caches' in window ? caches.delete(APP_PAGES_CACHE) : Promise.resolve(),
  ])
}

// ── install ─────────────────────────────────────────────────────────────────

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallState = {
  /** Running as the installed app (or installed from this browser just now). */
  installed: boolean
  /** Chrome / Edge / Android offered its install prompt: "Install app" can open it. */
  canPrompt: boolean
  /** iPhone / iPad Safari: installing is "Share → Add to Home Screen". */
  ios: boolean
}

let deferred: BeforeInstallPromptEvent | null = null
let installState: InstallState = { installed: false, canPrompt: false, ios: false }
const installListeners = new Set<() => void>()

function setInstall(patch: Partial<InstallState>) {
  installState = { ...installState, ...patch }
  for (const l of installListeners) l()
}

if (typeof window !== 'undefined') {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  installState = { installed: standalone, canPrompt: false, ios }
  // The browser offers this once, early: keep it for when the user taps "Install app".
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BeforeInstallPromptEvent
    setInstall({ canPrompt: true })
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    setInstall({ installed: true, canPrompt: false })
  })
}

const SERVER_INSTALL: InstallState = { installed: false, canPrompt: false, ios: false }

export function useInstall(): InstallState {
  return useSyncExternalStore(
    (l) => {
      installListeners.add(l)
      return () => installListeners.delete(l)
    },
    () => installState,
    () => SERVER_INSTALL,
  )
}

/** Opens the browser's install prompt; true if the user accepted. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false
  const event = deferred
  deferred = null
  setInstall({ canPrompt: false })
  await event.prompt()
  const { outcome } = await event.userChoice
  if (outcome === 'accepted') setInstall({ installed: true })
  return outcome === 'accepted'
}
