import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { JourneyListEvent } from '../JourneyList'

/** How long a dispatched event stays set before it expires. */
export const JOURNEY_LIST_EVENT_LIFETIME_MS = 1000

/**
 * Holds the one-shot list event (Archive All, Trash All, refetch…) that a
 * list's ⋮ menu or tabs dispatch to the list components, which react to it
 * in a `useEffect` keyed on `event`.
 *
 * The event stays set for {@link JOURNEY_LIST_EVENT_LIFETIME_MS} on purpose:
 * a content-type tab change dispatches its refetch before the shallow
 * `router.push` resolves, and the newly selected list only receives the event
 * (or even mounts) once the router has caught up.
 *
 * Every dispatch re-arms the event: any event still set is committed back to
 * `undefined` first, so dispatching the same event twice is always a change
 * consumers' effects can see (NES-1891, e.g. Archive All → Cancel → Archive
 * All within a second now reopens the dialog), and the expiry timer restarts
 * so an earlier dispatch's timer can't cut a later event short.
 *
 * Call `dispatchEvent` only from event handlers (it uses `flushSync`).
 */
export function useJourneyListEvent(): [
  JourneyListEvent | undefined,
  (event: JourneyListEvent) => void
] {
  const [event, setEvent] = useState<JourneyListEvent>()
  const eventRef = useRef<JourneyListEvent | undefined>(undefined)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  )

  useEffect(() => {
    return () => clearTimeout(timeoutRef.current)
  }, [])

  const dispatchEvent = useCallback((next: JourneyListEvent): void => {
    clearTimeout(timeoutRef.current)
    if (eventRef.current != null) {
      flushSync(() => setEvent(undefined))
    }
    eventRef.current = next
    setEvent(next)
    timeoutRef.current = setTimeout(() => {
      eventRef.current = undefined
      setEvent(undefined)
    }, JOURNEY_LIST_EVENT_LIFETIME_MS)
  }, [])

  return [event, dispatchEvent]
}
