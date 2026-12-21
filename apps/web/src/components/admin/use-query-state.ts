'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useEffectEvent, useState } from 'react'

/**
 * Admin lists keep their filters in the address, so the server renders the right page and
 * a link (or reload) shows the same view. `set` changes some params; empty ones are dropped.
 */
export function useQueryState() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const set = (patch: Record<string, string | number | null>, { push = false } = {}) => {
    const next = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '' || v === 0) next.delete(k)
      else next.set(k, String(v))
    }
    const qs = next.toString()
    const url = qs ? `${pathname}?${qs}` : pathname
    if (push) router.push(url, { scroll: false })
    else router.replace(url, { scroll: false })
  }
  return { params, set }
}

/** A search box value that updates the address 300 ms after typing stops. */
export function useSearchParam(initial: string, onSearch: (q: string) => void) {
  const [value, setValue] = useState(initial)
  const apply = useEffectEvent((q: string) => onSearch(q))
  useEffect(() => {
    if (value === initial) return
    const t = setTimeout(() => apply(value.trim()), 300)
    return () => clearTimeout(t)
  }, [value, initial])
  return [value, setValue] as const
}
