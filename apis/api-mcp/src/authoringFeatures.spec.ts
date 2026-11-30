import { fork } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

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
    toJSON: (): Record<string, unknown> => ({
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

  it('contains malformed identity configuration without leaking credential diagnostics or initializing the provider', async () => {
    const marker = 'controlled-private-credential-marker'
    const child = fork(
      fileURLToPath(
        new URL('../test/authoring-provider-process.ts', import.meta.url)
      ),
      [],
      {
        execArgv: ['--import', 'tsx'],
        env: { ...process.env, GOOGLE_APPLICATION_JSON: marker },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc']
      }
    )
    let diagnostics = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      diagnostics += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      diagnostics += chunk.toString()
    })
    const exited = once(child, 'exit')
    expect((await once(child, 'message'))[0]).toEqual({ features: [] })
    expect((await exited)[0]).toBe(0)
    expect(diagnostics).not.toContain(marker)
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

  it('rejects an in-flight cached result and ignores errors from a retired client after recovery', async () => {
    const flags = createAuthoringFeatures('key')
    try {
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
      const oldError = providerError
      const options = vi.mocked(createLaunchDarklyClient).mock.calls[0][1]!
      const retired = vi.mocked(createLaunchDarklyClient).mock.results[0].value
      let finish: () => void = () => undefined
      let evaluating: () => void = () => undefined
      const started = new Promise<void>((resolve) => {
        evaluating = resolve
      })
      allFlagsState.mockImplementationOnce(async () => {
        evaluating()
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return { valid: true, toJSON: () => ({ aiChatEditor: true }) }
      })
      const pending = flags.evaluate('alice')
      await started
      options.logger!.warn('Controlled retryable streaming failure')
      vi.mocked(createLaunchDarklyClient).mockReturnValueOnce({
        ...retired,
        close: vi.fn()
      })
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
      oldError()
      finish()
      expect(await pending).toEqual([])
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
    } finally {
      await flags.close()
    }
  })

  it('denies a warning during flag evaluation even when the cached state is valid', async () => {
    const flags = createAuthoringFeatures('key')
    try {
      await flags.evaluate('alice')
      const options = vi.mocked(createLaunchDarklyClient).mock.calls[0][1]!
      allFlagsState.mockImplementationOnce(async () => {
        options.logger!.warn('Controlled retryable streaming failure')
        return { valid: true, toJSON: () => ({ aiChatEditor: true }) }
      })
      expect(await flags.evaluate('alice')).toEqual([])
    } finally {
      await flags.close()
    }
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
