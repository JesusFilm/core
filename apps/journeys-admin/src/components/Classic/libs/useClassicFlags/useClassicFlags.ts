import { useEffect, useState } from 'react'

import { getFirebaseAuth } from '../../../../libs/auth'

export type ClassicFlags = Record<string, boolean>

export interface ClassicFlagsState {
  flags: ClassicFlags
  /** true once flags came from the cache or the network, or both failed */
  flagsReady: boolean
}

export const FLAGS_CACHE_KEY_PREFIX = 'classic-flags:'

function cacheKey(userId: string): string {
  return `${FLAGS_CACHE_KEY_PREFIX}${userId}`
}

function readCache(userId: string): ClassicFlags | undefined {
  try {
    const cached = window.localStorage.getItem(cacheKey(userId))
    if (cached == null) return undefined
    return JSON.parse(cached) as ClassicFlags
  } catch {
    return undefined
  }
}

function writeCache(userId: string, flags: ClassicFlags): void {
  try {
    window.localStorage.setItem(cacheKey(userId), JSON.stringify(flags))
  } catch {
    // storage full or blocked: flags still work for this visit
  }
}

function toBooleanFlags(json: Record<string, unknown>): ClassicFlags {
  return Object.fromEntries(
    Object.entries(json).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
    )
  )
}

async function fetchFlags(): Promise<ClassicFlags> {
  const token = await getFirebaseAuth().currentUser?.getIdToken()
  const response = await fetch('/api/flags', {
    credentials: 'same-origin',
    headers: token != null ? { Authorization: `Bearer ${token}` } : undefined
  })
  if (!response.ok) throw new Error(`flags request failed: ${response.status}`)
  return toBooleanFlags((await response.json()) as Record<string, unknown>)
}

/**
 * Feature flags for the classic page, which has no getServerSideProps to get
 * them from. Shows the last flags cached on this device straight away, then
 * replaces them with fresh ones from `/api/flags` and caches those.
 */
export function useClassicFlags(userId: string | undefined): ClassicFlagsState {
  const [state, setState] = useState<ClassicFlagsState>({
    flags: {},
    flagsReady: false
  })

  useEffect(() => {
    if (userId == null) return
    let cancelled = false

    const cached = readCache(userId)
    if (cached != null) setState({ flags: cached, flagsReady: true })

    fetchFlags()
      .then((flags) => {
        writeCache(userId, flags)
        if (!cancelled) setState({ flags, flagsReady: true })
      })
      .catch(() => {
        if (!cancelled)
          setState((previous) => ({ ...previous, flagsReady: true }))
      })

    return () => {
      cancelled = true
    }
  }, [userId])

  return state
}
