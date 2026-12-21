'use client'

import { useSyncExternalStore } from 'react'

/** Which offline overlay is open (one at a time), so any screen can open one. */
type Panel = 'sync' | 'install' | 'logout' | 'import' | 'consent' | null

let panel: Panel = null
const listeners = new Set<() => void>()

export function openPanel(next: Panel) {
  panel = next
  for (const l of listeners) l()
}

export function usePanel(): Panel {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => panel,
    () => null,
  )
}
