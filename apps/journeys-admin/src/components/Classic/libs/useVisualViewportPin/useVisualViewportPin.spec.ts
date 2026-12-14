import { act, renderHook } from '@testing-library/react'

import {
  VIEWPORT_SETTLE_DELAY,
  useVisualViewportPin
} from './useVisualViewportPin'

describe('useVisualViewportPin', () => {
  const originalViewport = window.visualViewport
  let viewport: EventTarget & { offsetTop: number }

  beforeEach(() => {
    vi.useFakeTimers()
    viewport = Object.assign(new EventTarget(), { offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalViewport
    })
  })

  it('starts at the top and settled', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    expect(result.current).toEqual({ offsetTop: 0, settling: false })
  })

  it('reports settling while the viewport moves, without chasing it', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 120
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
    })

    expect(result.current).toEqual({ offsetTop: 0, settling: true })
  })

  it('publishes the offset once the viewport has been still', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 120
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(VIEWPORT_SETTLE_DELAY - 1)
    })
    // still moving: the timer starts again
    viewport.offsetTop = 260
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(VIEWPORT_SETTLE_DELAY - 1)
    })
    expect(result.current.settling).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toEqual({ offsetTop: 260, settling: false })
  })

  it('returns to the top when the keyboard closes', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 260
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(VIEWPORT_SETTLE_DELAY)
    })
    viewport.offsetTop = 0
    act(() => {
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(VIEWPORT_SETTLE_DELAY)
    })

    expect(result.current).toEqual({ offsetTop: 0, settling: false })
  })
})
