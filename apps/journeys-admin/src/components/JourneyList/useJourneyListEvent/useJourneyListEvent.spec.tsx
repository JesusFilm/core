import { act, render } from '@testing-library/react'
import { ReactElement, useEffect } from 'react'

import type { JourneyListEvent } from '../JourneyList'

import {
  JOURNEY_LIST_EVENT_LIFETIME_MS,
  useJourneyListEvent
} from './useJourneyListEvent'

function Consumer({
  event,
  onFire
}: {
  event?: JourneyListEvent
  onFire: (event: JourneyListEvent) => void
}): ReactElement | null {
  // Mirrors how list components react to a bulk-action event: an effect
  // keyed on `event` that opens a dialog or refetches.
  useEffect(() => {
    if (event != null) onFire(event)
  }, [event, onFire])
  return null
}

function renderHarness(): {
  dispatch: (event: JourneyListEvent) => void
  fired: JourneyListEvent[]
  getEvent: () => JourneyListEvent | undefined
} {
  const fired: JourneyListEvent[] = []
  const onFire = (event: JourneyListEvent): void => {
    fired.push(event)
  }
  let dispatch: (event: JourneyListEvent) => void = () => undefined
  let currentEvent: JourneyListEvent | undefined

  function Harness(): ReactElement {
    const [event, dispatchEvent] = useJourneyListEvent()
    dispatch = dispatchEvent
    currentEvent = event
    return <Consumer event={event} onFire={onFire} />
  }

  render(<Harness />)
  return { dispatch: (e) => dispatch(e), fired, getEvent: () => currentEvent }
}

describe('useJourneyListEvent', () => {
  it('delivers an event to consumer effects once', () => {
    const { dispatch, fired } = renderHarness()

    act(() => dispatch('archiveAllActive'))

    expect(fired).toEqual(['archiveAllActive'])
  })

  it('delivers the same event again when it is dispatched twice in a row', () => {
    const { dispatch, fired } = renderHarness()

    act(() => dispatch('archiveAllActive'))
    act(() => dispatch('archiveAllActive'))

    expect(fired).toEqual(['archiveAllActive', 'archiveAllActive'])
  })

  describe('expiry', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('keeps the event set until its lifetime elapses, so a list that mounts after the route change still receives it', () => {
      const { dispatch, getEvent } = renderHarness()

      act(() => dispatch('refetchActive'))
      act(() => {
        vi.advanceTimersByTime(JOURNEY_LIST_EVENT_LIFETIME_MS - 1)
      })
      expect(getEvent()).toBe('refetchActive')

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(getEvent()).toBeUndefined()
    })

    it('restarts the lifetime when another event is dispatched', () => {
      const { dispatch, getEvent } = renderHarness()

      act(() => dispatch('archiveAllActive'))
      act(() => {
        vi.advanceTimersByTime(JOURNEY_LIST_EVENT_LIFETIME_MS - 100)
      })
      act(() => dispatch('trashAllActive'))
      act(() => {
        vi.advanceTimersByTime(100)
      })

      expect(getEvent()).toBe('trashAllActive')
    })

    it('delivers a repeat after the first event has expired', () => {
      const { dispatch, fired } = renderHarness()

      act(() => dispatch('archiveAllActive'))
      act(() => {
        vi.advanceTimersByTime(JOURNEY_LIST_EVENT_LIFETIME_MS)
      })
      act(() => dispatch('archiveAllActive'))

      expect(fired).toEqual(['archiveAllActive', 'archiveAllActive'])
    })
  })

  it('delivers different events in order', () => {
    const { dispatch, fired } = renderHarness()

    act(() => dispatch('restoreAllArchived'))
    act(() => dispatch('trashAllArchived'))

    expect(fired).toEqual(['restoreAllArchived', 'trashAllArchived'])
  })
})
