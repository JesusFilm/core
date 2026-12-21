import { EventEmitter } from 'node:events'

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

  beforeEach(async () => {
    await import(
      /* webpackChunkName: "mcp-authoring-identity" */ './authoringIdentity'
    )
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
    const events = new EventEmitter()
    vi.mocked(createLaunchDarklyClient).mockReturnValue({
      initialized: () => true,
      allFlagsState,
      close,
      on: (event: string, listener: () => void) => {
        if (event === 'error') providerError = listener
        return events.on(event, listener)
      },
      removeListener: events.removeListener.bind(events)
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
  })

  it('warms the service SDK before the first actor requests capabilities', async () => {
    const flags = createAuthoringFeatures('key')
    try {
      await vi.waitFor(() =>
        expect(createLaunchDarklyClient).toHaveBeenCalledOnce()
      )
      expect(auth.getUser).not.toHaveBeenCalled()
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
    } finally {
      await flags.close()
    }
  })

  it.each(['ready', 'failed'])(
    'cleans up the readiness deadline and listeners after the SDK emits %s',
    async (event) => {
      vi.useFakeTimers()
      let snapshotReady = false
      const sdk = Object.assign(new EventEmitter(), {
        initialized: () => snapshotReady,
        allFlagsState,
        close
      })
      vi.mocked(createLaunchDarklyClient).mockReturnValue(
        sdk as unknown as ReturnType<typeof createLaunchDarklyClient>
      )
      const flags = createAuthoringFeatures('key')
      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(sdk.listenerCount('ready')).toBe(1)
        expect(sdk.listenerCount('failed')).toBe(1)
        expect(vi.getTimerCount()).toBe(1)
        snapshotReady = event === 'ready'
        sdk.emit(event)
        await vi.advanceTimersByTimeAsync(0)
        expect(sdk.listenerCount('ready')).toBe(0)
        expect(sdk.listenerCount('failed')).toBe(0)
        expect(close).toHaveBeenCalledTimes(snapshotReady ? 0 : 1)
        expect(vi.getTimerCount()).toBe(snapshotReady ? 0 : 1)
        if (snapshotReady) {
          expect(await flags.evaluate('alice')).toContain('aiChatEditor')
        } else {
          expect(allFlagsState).not.toHaveBeenCalled()
          await vi.advanceTimersByTimeAsync(100)
          expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
        }
      } finally {
        await flags.close()
        await vi.advanceTimersByTimeAsync(0)
        expect(vi.getTimerCount()).toBe(0)
        expect(sdk.listenerCount('ready')).toBe(0)
        expect(sdk.listenerCount('failed')).toBe(0)
        vi.useRealTimers()
      }
    }
  )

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

  it('uses verified request targeting without a second identity lookup and retains live fallback', async () => {
    const flags = createAuthoringFeatures('key')
    const targeting = {
      key: 'alice',
      firstName: 'Private Alice',
      email: 'private@synthetic.example'
    }
    try {
      expect(await flags.evaluate('alice', targeting)).toEqual([
        'aiChatEditor',
        'websiteMode'
      ])
      expect(auth.getUser).not.toHaveBeenCalled()
      expect(allFlagsState).toHaveBeenCalledWith(targeting)
      expect(await flags.evaluate('alice')).toEqual([
        'aiChatEditor',
        'websiteMode'
      ])
      expect(auth.getUser).toHaveBeenCalledExactlyOnceWith('alice')
      expect(allFlagsState).toHaveBeenLastCalledWith({
        key: 'alice',
        firstName: 'alice',
        email: 'alice@synthetic.example'
      })
    } finally {
      await flags.close()
    }
  })

  it('rejects mismatched verified targeting without falling back or evaluating flags', async () => {
    const flags = createAuthoringFeatures('key')
    try {
      expect(await flags.evaluate('alice', { key: 'bob' })).toEqual([])
      expect(auth.getUser).not.toHaveBeenCalled()
      expect(allFlagsState).not.toHaveBeenCalled()
    } finally {
      await flags.close()
    }
  })

  it('denies disabled live identity even after successful discovery with verified targeting', async () => {
    const flags = createAuthoringFeatures('key')
    try {
      expect(await flags.evaluate('alice', { key: 'alice' })).toContain(
        'aiChatEditor'
      )
      allFlagsState.mockClear()
      vi.mocked(auth.getUser).mockResolvedValueOnce({
        uid: 'alice',
        disabled: true
      } as Awaited<ReturnType<typeof auth.getUser>>)
      expect(await flags.evaluate('alice')).toEqual([])
      expect(auth.getUser).toHaveBeenCalledExactlyOnceWith('alice')
      expect(allFlagsState).not.toHaveBeenCalled()
    } finally {
      await flags.close()
    }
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

  it('recovers an unhealthy stream in the background before another request', async () => {
    vi.useFakeTimers()
    const flags = createAuthoringFeatures('key')
    try {
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
      providerError()
      await vi.advanceTimersByTimeAsync(0)
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('retries an unavailable first snapshot without an actor request', async () => {
    vi.useFakeTimers()
    vi.mocked(createLaunchDarklyClient).mockImplementationOnce(() => {
      throw new Error('controlled startup failure')
    })
    const flags = createAuthoringFeatures('key')
    try {
      await vi.advanceTimersByTimeAsync(100)
      expect(auth.getUser).not.toHaveBeenCalled()
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('shares one delayed fresh snapshot across concurrent recovering callers', async () => {
    vi.useFakeTimers()
    const flags = createAuthoringFeatures('key')
    let finish!: () => void
    try {
      await flags.evaluate('alice')
      const original = vi.mocked(createLaunchDarklyClient).mock.results[0].value
      const replacement = new EventEmitter()
      let snapshotReady = false
      finish = () => {
        snapshotReady = true
        replacement.emit('ready')
      }
      vi.mocked(createLaunchDarklyClient).mockReturnValueOnce({
        ...original,
        initialized: () => snapshotReady,
        close: vi.fn(),
        on: replacement.on.bind(replacement),
        removeListener: replacement.removeListener.bind(replacement)
      })
      providerError()
      const pending = Promise.all(
        Array.from({ length: 10 }, () => flags.evaluate('alice'))
      )
      await vi.advanceTimersByTimeAsync(200)
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
      expect(allFlagsState).toHaveBeenCalledOnce()
      finish()
      expect(await pending).toEqual(
        Array.from({ length: 10 }, () => ['aiChatEditor', 'websiteMode'])
      )
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('rejects an invalid first flag state and recovers to a verified snapshot', async () => {
    vi.useFakeTimers()
    const flags = createAuthoringFeatures('key')
    try {
      valid = false
      expect(await flags.evaluate('alice')).toEqual([])
      valid = true
      await vi.advanceTimersByTimeAsync(0)
      expect(await flags.evaluate('alice')).toEqual([
        'aiChatEditor',
        'websiteMode'
      ])
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('bounds retry frequency and stops backoff on shutdown without logging provider data', async () => {
    vi.useFakeTimers()
    const logger = { info: vi.fn() }
    vi.mocked(createLaunchDarklyClient).mockImplementation(() => {
      throw new Error('private-provider-error-sentinel')
    })
    const flags = createAuthoringFeatures('private-sdk-key-sentinel', logger)
    try {
      await vi.advanceTimersByTimeAsync(100000)
      const attempts = vi.mocked(createLaunchDarklyClient).mock.calls.length
      expect(attempts).toBeGreaterThan(2)
      expect(attempts).toBeLessThan(20)
      expect(logger.info).toHaveBeenCalledWith({
        event: 'authoring_sdk_retry',
        retryMs: 30000
      })
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain('sentinel')
      await flags.close()
      await vi.advanceTimersByTimeAsync(60000)
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(attempts)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('bounds stalled initialization and cancels an outstanding replacement at shutdown', async () => {
    vi.useFakeTimers()
    const events = new EventEmitter()
    const sdk = vi.mocked(createLaunchDarklyClient).getMockImplementation()!(
      'key'
    )
    vi.mocked(createLaunchDarklyClient).mockReturnValue({
      ...sdk,
      initialized: () => false,
      on: events.on.bind(events),
      removeListener: events.removeListener.bind(events)
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
    const flags = createAuthoringFeatures('key')
    try {
      const first = flags.evaluate('alice')
      await vi.advanceTimersByTimeAsync(10000)
      expect(await first).toEqual([])
      expect(close).toHaveBeenCalledOnce()
      expect(events.listenerCount('ready')).toBe(0)
      expect(events.listenerCount('failed')).toBe(0)
      await vi.advanceTimersByTimeAsync(100)
      const pending = flags.evaluate('alice')
      await vi.advanceTimersByTimeAsync(0)
      await flags.close()
      expect(await pending).toEqual([])
      expect(events.listenerCount('ready')).toBe(0)
      expect(events.listenerCount('failed')).toBe(0)
      events.emit('ready')
      await vi.advanceTimersByTimeAsync(60000)
      expect(createLaunchDarklyClient).toHaveBeenCalledTimes(2)
      expect(close).toHaveBeenCalledTimes(2)
      expect(await flags.evaluate('alice')).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('keeps warming a slow first snapshot after an evaluation stops waiting', async () => {
    vi.useFakeTimers()
    const snapshot = new EventEmitter()
    let snapshotReady = false
    const sdk = vi.mocked(createLaunchDarklyClient).getMockImplementation()!(
      'key'
    )
    vi.mocked(createLaunchDarklyClient).mockReturnValue({
      ...sdk,
      initialized: () => snapshotReady,
      on: snapshot.on.bind(snapshot),
      removeListener: snapshot.removeListener.bind(snapshot)
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
    const flags = createAuthoringFeatures('key')
    try {
      const pending = flags.evaluate('alice')
      await vi.advanceTimersByTimeAsync(3000)
      expect(await pending).toEqual([])
      expect(close).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2000)
      snapshotReady = true
      snapshot.emit('ready')
      await vi.advanceTimersByTimeAsync(0)
      expect(snapshot.listenerCount('ready')).toBe(0)
      expect(snapshot.listenerCount('failed')).toBe(0)
      expect(await flags.evaluate('alice')).toContain('aiChatEditor')
      expect(createLaunchDarklyClient).toHaveBeenCalledOnce()
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('does not trust initialization that warns before the SDK factory returns', async () => {
    vi.useFakeTimers()
    const create = vi.mocked(createLaunchDarklyClient).getMockImplementation()!
    vi.mocked(createLaunchDarklyClient).mockImplementationOnce(
      (key, options) => {
        options!.logger!.warn('controlled synchronous initialization failure')
        return create(key, options)
      }
    )
    const flags = createAuthoringFeatures('key')
    try {
      const pending = flags.evaluate('alice')
      await vi.advanceTimersByTimeAsync(0)
      expect(allFlagsState).not.toHaveBeenCalled()
      await flags.close()
      expect(await pending).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      await flags.close()
      vi.useRealTimers()
    }
  })

  it('does not start a client when closed before warmup or without configuration', async () => {
    const configured = createAuthoringFeatures('key')
    const unconfigured = createAuthoringFeatures()
    await configured.close()
    await unconfigured.close()
    expect(createLaunchDarklyClient).not.toHaveBeenCalled()
    expect(await configured.evaluate('alice')).toEqual([])
    expect(await unconfigured.evaluate('alice')).toEqual([])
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
      initialized: () => {
        throw new Error('controlled SDK failure')
      },
      removeListener: vi.fn()
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
    expect(await failed.evaluate('alice')).toEqual([])
    await failed.close()
  })
})
