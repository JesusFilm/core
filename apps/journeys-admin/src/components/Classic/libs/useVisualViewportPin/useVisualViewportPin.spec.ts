import { act, renderHook } from '@testing-library/react'

import { useVisualViewportPin } from './useVisualViewportPin'

describe('useVisualViewportPin', () => {
  const originalViewport = window.visualViewport
  let viewport: EventTarget & { offsetTop: number; height: number }

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 664 })
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport
    })
  })

  afterEach(() => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalViewport
    })
  })

  it('starts at the top with the full height', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    expect(result.current).toEqual({ offsetTop: 0, height: 664 })
  })

  it('follows the viewport as the keyboard opens and the page is panned', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.height = 360
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(result.current).toEqual({ offsetTop: 0, height: 360 })

    viewport.offsetTop = 120
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
    })
    expect(result.current).toEqual({ offsetTop: 120, height: 360 })
  })

  it('returns to the top when the keyboard closes', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 260
    viewport.height = 360
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
    })
    viewport.offsetTop = 0
    viewport.height = 664
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })

    expect(result.current).toEqual({ offsetTop: 0, height: 664 })
  })
})
