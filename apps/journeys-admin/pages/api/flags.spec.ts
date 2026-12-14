import type { NextApiRequest, NextApiResponse } from 'next'
import { getFirebaseAuth, getTokensFromObject } from 'next-firebase-auth-edge'
import { type Mock } from 'vitest'

import { getLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'

import handler from './flags'

vi.mock('next-firebase-auth-edge', () => ({
  getTokensFromObject: vi.fn(),
  getFirebaseAuth: vi.fn()
}))

vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  getLaunchDarklyClient: vi.fn()
}))

const mockGetTokensFromObject = getTokensFromObject as unknown as Mock
const mockGetFirebaseAuth = getFirebaseAuth as unknown as Mock
const mockGetLaunchDarklyClient = getLaunchDarklyClient as unknown as Mock

interface CapturedRes {
  res: NextApiResponse
  status: Mock
  json: Mock
  setHeader: Mock
}

function mockResponse(): CapturedRes {
  const json = vi.fn()
  const status = vi.fn(() => ({ json }))
  const setHeader = vi.fn()
  const res = { status, json, setHeader } as unknown as NextApiResponse
  return { res, status, json, setHeader }
}

function flagsReq(overrides: Partial<NextApiRequest> = {}): NextApiRequest {
  return {
    method: 'GET',
    headers: {},
    cookies: {},
    ...overrides
  } as unknown as NextApiRequest
}

describe('api/flags', () => {
  const allFlagsState = vi.fn()
  const verifyIdToken = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    allFlagsState.mockResolvedValue({
      toJSON: () => ({ editorAnalytics: true })
    })
    mockGetLaunchDarklyClient.mockResolvedValue({ allFlagsState })
    mockGetFirebaseAuth.mockReturnValue({ verifyIdToken })
    mockGetTokensFromObject.mockResolvedValue(null)
  })

  it('rejects anything but GET', async () => {
    const { res, status, json } = mockResponse()

    await handler(flagsReq({ method: 'POST' }), res)

    expect(status).toHaveBeenCalledWith(405)
    expect(json).toHaveBeenCalledWith({ error: 'method not allowed' })
    expect(mockGetLaunchDarklyClient).not.toHaveBeenCalled()
  })

  it('evaluates flags for the user in the auth cookie', async () => {
    mockGetTokensFromObject.mockResolvedValue({
      decodedToken: { uid: 'userId', name: 'Amin', email: 'amin@example.com' }
    })
    const { res, status, json, setHeader } = mockResponse()

    await handler(flagsReq(), res)

    const ldUser = {
      key: 'userId',
      firstName: 'Amin',
      email: 'amin@example.com'
    }
    expect(mockGetLaunchDarklyClient).toHaveBeenCalledWith(ldUser)
    expect(allFlagsState).toHaveBeenCalledWith(ldUser)
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
    expect(status).toHaveBeenCalledWith(200)
    expect(json).toHaveBeenCalledWith({ editorAnalytics: true })
    expect(verifyIdToken).not.toHaveBeenCalled()
  })

  it('falls back to the bearer token when there is no cookie', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'bearerUserId' })
    const { res, json } = mockResponse()

    await handler(
      flagsReq({ headers: { authorization: 'Bearer id-token' } }),
      res
    )

    expect(verifyIdToken).toHaveBeenCalledWith('id-token')
    expect(allFlagsState).toHaveBeenCalledWith({
      key: 'bearerUserId',
      firstName: undefined,
      email: undefined
    })
    expect(json).toHaveBeenCalledWith({ editorAnalytics: true })
  })

  it('answers 503 when flags cannot be evaluated', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockGetLaunchDarklyClient.mockRejectedValue(new Error('no sdk key'))
    const { res, status, json } = mockResponse()

    await handler(flagsReq(), res)

    expect(status).toHaveBeenCalledWith(503)
    expect(json).toHaveBeenCalledWith({ error: 'flags unavailable' })
  })

  it('evaluates flags anonymously when the user cannot be identified', async () => {
    mockGetTokensFromObject.mockRejectedValue(new Error('bad cookie'))
    verifyIdToken.mockRejectedValue(new Error('bad token'))
    const { res, status } = mockResponse()

    await handler(flagsReq({ headers: { authorization: 'Bearer nope' } }), res)

    expect(allFlagsState).toHaveBeenCalledWith(
      expect.objectContaining({ anonymous: true })
    )
    expect(status).toHaveBeenCalledWith(200)
  })
})
