import { renderHook } from '@testing-library/react'

import { useClassicToolbarHeight } from './useClassicToolbarHeight'

function mockUserAgent(userAgent: string): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

describe('useClassicToolbarHeight', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is the plain height on Safari', () => {
    mockUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
    )

    const { result } = renderHook(() => useClassicToolbarHeight())

    expect(result.current).toEqual({ height: 48, topSpace: 0 })
  })

  it('adds 8px above the buttons on Chrome for iOS', () => {
    mockUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1'
    )

    const { result } = renderHook(() => useClassicToolbarHeight())

    expect(result.current).toEqual({ height: 56, topSpace: 8 })
  })

  it('adds 8px above the buttons on Chrome for Android', () => {
    mockUserAgent(
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    )

    const { result } = renderHook(() => useClassicToolbarHeight())

    expect(result.current).toEqual({ height: 56, topSpace: 8 })
  })
})
