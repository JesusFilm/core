import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import { auth } from '@core/yoga/firebaseClient'

import { createAuthoringFeatures } from './authoringFeatures'

vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  createLaunchDarklyClient: vi.fn()
}))
vi.mock('@core/yoga/firebaseClient', () => ({ auth: { getUser: vi.fn() } }))

describe('MCP current actor targeting', () => {
  let enabled = true
  let valid = true
  let providerError: () => void
  const close = vi.fn()
  const allFlagsState = vi.fn(async (user: { key: string }) => ({
    valid,
    toJSON: () => ({
      aiChatEditor: enabled && user.key === 'alice',
      websiteMode: true,
      editJourneyTrackingMetrics: 'true'
    })
  }))

  beforeEach(() => {
    enabled = true
    valid = true
    vi.clearAllMocks()
    vi.mocked(auth.getUser).mockImplementation(
      async (uid) =>
        ({
          uid,
          displayName: uid,
          email: `${uid}@synthetic.example`
        }) as Awaited<ReturnType<typeof auth.getUser>>
    )
    vi.mocked(createLaunchDarklyClient).mockReturnValue({
      waitForInitialization: async () => undefined,
      initialized: () => true,
      allFlagsState,
      close,
      on: (_event: string, listener: () => void) => {
        providerError = listener
      }
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
  })

  it('isolates simultaneous actors, uses trusted Admin identity, and refreshes without a new grant', async () => {
    const flags = createAuthoringFeatures('environment-one-key')
    try {
      expect(
        await Promise.all([flags.evaluate('alice'), flags.evaluate('bob')])
      ).toEqual([['aiChatEditor', 'websiteMode'], ['websiteMode']])
      expect(allFlagsState).toHaveBeenCalledWith({
        key: 'alice',
        firstName: 'alice',
        email: 'alice@synthetic.example'
      })
      enabled = false
      expect(await flags.evaluate('alice')).toEqual(['websiteMode'])
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(1)
    } finally {
      await flags.close()
    }
    expect(close).toHaveBeenCalledOnce()
    expect(await flags.evaluate('alice')).toEqual([])
  })

  it('isolates SDK state between service environments', async () => {
    const first = createAuthoringFeatures('one')
    const second = createAuthoringFeatures('two')
    await first.evaluate('alice')
    await second.evaluate('alice')
    expect(
      vi.mocked(createLaunchDarklyClient).mock.calls.map(([key]) => key)
    ).toEqual(['one', 'two'])
    await first.close()
    await second.close()
  })

  it('fails closed on missing configuration, invalid state, identity mismatch, outages and failed initialization', async () => {
    expect(await createAuthoringFeatures().evaluate('alice')).toEqual([])
    const flags = createAuthoringFeatures('key')
    valid = false
    expect(await flags.evaluate('alice')).toEqual([])
    vi.mocked(auth.getUser).mockRejectedValueOnce(
      new Error('controlled identity outage')
    )
    expect(await flags.evaluate('alice')).toEqual([])
    vi.mocked(auth.getUser).mockResolvedValueOnce({ uid: 'bob' } as Awaited<
      ReturnType<typeof auth.getUser>
    >)
    expect(await flags.evaluate('alice')).toEqual([])
    providerError()
    vi.mocked(createLaunchDarklyClient).mockImplementationOnce(() => {
      throw new Error('controlled provider outage')
    })
    expect(await flags.evaluate('alice')).toEqual([])
    await flags.close()
    const failed = createAuthoringFeatures('key')
    vi.mocked(createLaunchDarklyClient).mockReturnValueOnce({
      on: vi.fn(),
      close,
      waitForInitialization: async () => {
        throw new Error('controlled timeout')
      }
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
    expect(await failed.evaluate('alice')).toEqual([])
    await failed.close()
  })
})
