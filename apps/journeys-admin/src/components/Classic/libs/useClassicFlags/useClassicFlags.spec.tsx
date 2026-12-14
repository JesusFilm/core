import { renderHook, waitFor } from '@testing-library/react'
import { type Mock } from 'vitest'

import { getFirebaseAuth } from '../../../../libs/auth'

import { FLAGS_CACHE_KEY_PREFIX, useClassicFlags } from './useClassicFlags'

vi.mock('../../../../libs/auth', () => ({
  getFirebaseAuth: vi.fn()
}))

const mockGetFirebaseAuth = getFirebaseAuth as unknown as Mock

function mockFlagsResponse(body: unknown, ok = true): Mock {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 500,
    json: async () => body
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('useClassicFlags', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mockGetFirebaseAuth.mockReturnValue({
      currentUser: { getIdToken: vi.fn().mockResolvedValue('id-token') }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('waits for a user before fetching', () => {
    const fetchMock = mockFlagsResponse({})

    const { result } = renderHook(() => useClassicFlags(undefined))

    expect(result.current).toEqual({ flags: {}, flagsReady: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches flags with the id token and caches them', async () => {
    const fetchMock = mockFlagsResponse({
      editorAnalytics: true,
      $flagsState: {},
      $valid: true
    })

    const { result } = renderHook(() => useClassicFlags('userId'))

    await waitFor(() => expect(result.current.flagsReady).toBe(true))
    expect(fetchMock).toHaveBeenCalledWith('/api/flags', {
      credentials: 'same-origin',
      headers: { Authorization: 'Bearer id-token' }
    })
    expect(result.current.flags).toEqual({
      editorAnalytics: true,
      $valid: true
    })
    expect(
      window.localStorage.getItem(`${FLAGS_CACHE_KEY_PREFIX}userId`)
    ).toBe(JSON.stringify({ editorAnalytics: true, $valid: true }))
  })

  it('uses cached flags when the request fails', async () => {
    window.localStorage.setItem(
      `${FLAGS_CACHE_KEY_PREFIX}userId`,
      JSON.stringify({ aiChatEditor: true })
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    const { result } = renderHook(() => useClassicFlags('userId'))

    await waitFor(() => expect(result.current.flagsReady).toBe(true))
    expect(result.current.flags).toEqual({ aiChatEditor: true })
  })

  it('falls back to no flags without a cache or a response', async () => {
    mockFlagsResponse({}, false)

    const { result } = renderHook(() => useClassicFlags('userId'))

    await waitFor(() => expect(result.current.flagsReady).toBe(true))
    expect(result.current.flags).toEqual({})
  })

  it('does not read another user’s cached flags', async () => {
    window.localStorage.setItem(
      `${FLAGS_CACHE_KEY_PREFIX}otherUser`,
      JSON.stringify({ aiChatEditor: true })
    )
    mockFlagsResponse({}, false)

    const { result } = renderHook(() => useClassicFlags('userId'))

    await waitFor(() => expect(result.current.flagsReady).toBe(true))
    expect(result.current.flags).toEqual({})
  })
})
