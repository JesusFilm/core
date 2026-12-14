import { act, renderHook } from '@testing-library/react'

import { useVisualViewportPin } from './useVisualViewportPin'

describe('useVisualViewportPin', () => {
  const originalViewport = window.visualViewport
  let viewport: EventTarget & { offsetTop: number }

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), { offsetTop: 0 })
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

  it('starts at the top', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    expect(result.current).toBe(0)
  })

  it('follows the viewport as it moves', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 120
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
    })
    expect(result.current).toBe(120)

    viewport.offsetTop = 260
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(result.current).toBe(260)
  })

  it('returns to the top when the keyboard closes', () => {
    const { result } = renderHook(() => useVisualViewportPin())

    viewport.offsetTop = 260
    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
    })
    viewport.offsetTop = 0
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })

    expect(result.current).toBe(0)
  })
})
