import { runIfLeader } from './leader'

const redisMock = vi.hoisted(() => ({
  set: vi.fn(),
  eval: vi.fn(),
  quit: vi.fn(),
  on: vi.fn()
}))

vi.mock('ioredis', () => ({
  default: vi.fn(function () {
    return redisMock
  })
}))

const LOCK_TTL_MS = 1000
const RENEW_INTERVAL_MS = LOCK_TTL_MS / 2
const CONTEND_DELAY_MS = 100

type RenewResponse = number | Error

function createDeferred<T = void>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: Error) => void
} {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function queueRenewResponses(responses: RenewResponse[]): void {
  redisMock.eval.mockImplementation(async (script: string) => {
    if (!script.includes('PEXPIRE')) return 1
    const response = responses.shift() ?? 1
    if (response instanceof Error) throw response
    return response
  })
}

async function startupPendingAcrossReacquisition(
  task: () => Promise<void> | void
): Promise<void> {
  void runIfLeader(task, {
    lockKey: 'leader-spec',
    lockTtlMs: LOCK_TTL_MS,
    contendDelayMs: CONTEND_DELAY_MS
  })
  await vi.advanceTimersByTimeAsync(RENEW_INTERVAL_MS + CONTEND_DELAY_MS)
}

describe('runIfLeader', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'once').mockReturnValue(process)
    redisMock.set.mockResolvedValue('OK')
    redisMock.quit.mockResolvedValue('OK')
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('retries a failed startup it joined once a renewal confirms the reacquired lease after a transient error', async () => {
    const firstStartup = createDeferred()
    const task = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstStartup.promise)
      .mockResolvedValue(undefined)
    queueRenewResponses([0, new Error('redis timeout')])

    await startupPendingAcrossReacquisition(task)
    expect(task).toHaveBeenCalledTimes(1)

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(RENEW_INTERVAL_MS)
    expect(task).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(RENEW_INTERVAL_MS * 4)
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('drops the deferred startup when the ownership check finds a successor holds the lock', async () => {
    const firstStartup = createDeferred()
    const task = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstStartup.promise)
      .mockResolvedValue(undefined)
    queueRenewResponses([0, 0])
    redisMock.set.mockResolvedValueOnce('OK').mockResolvedValueOnce('OK')

    await startupPendingAcrossReacquisition(task)
    redisMock.set.mockResolvedValue(null)

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(RENEW_INTERVAL_MS * 4)

    expect(task).toHaveBeenCalledTimes(1)
  })

  it('cancels the deferred startup when release stops renewal while ownership confirmation is pending', async () => {
    const signalHandlers = new Map<string, () => void>()
    vi.spyOn(process, 'once').mockImplementation(((
      event: string,
      listener: () => void
    ) => {
      signalHandlers.set(event, listener)
      return process
    }) as typeof process.once)
    vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)

    const firstStartup = createDeferred()
    const ownershipCheck = createDeferred<number>()
    const releaseCommand = createDeferred<number>()
    const task = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstStartup.promise)
      .mockResolvedValue(undefined)

    let renewCalls = 0
    redisMock.eval.mockImplementation(async (script: string) => {
      if (!script.includes('PEXPIRE')) return releaseCommand.promise
      renewCalls += 1
      if (renewCalls === 1) return 0
      return ownershipCheck.promise
    })

    await startupPendingAcrossReacquisition(task)
    expect(task).toHaveBeenCalledTimes(1)

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(renewCalls).toBe(2)

    signalHandlers.get('SIGTERM')?.()
    ownershipCheck.resolve(1)
    await vi.advanceTimersByTimeAsync(0)

    expect(task).toHaveBeenCalledTimes(1)

    releaseCommand.resolve(1)
    await vi.advanceTimersByTimeAsync(RENEW_INTERVAL_MS * 2)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('cancels the deferred startup when a renewal reply arrives after the lock TTL and reconfirmation sees a successor', async () => {
    const firstStartup = createDeferred()
    const staleRenewal = createDeferred<number>()
    const pendingIntervalRenewals: Array<
      ReturnType<typeof createDeferred<number>>
    > = []
    const task = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstStartup.promise)
      .mockResolvedValue(undefined)

    let renewCalls = 0
    let staleResolved = false
    redisMock.eval.mockImplementation(async (script: string) => {
      if (!script.includes('PEXPIRE')) return 1
      renewCalls += 1
      if (renewCalls === 1) return 0
      if (renewCalls === 2) return staleRenewal.promise
      if (!staleResolved) {
        const deferred = createDeferred<number>()
        pendingIntervalRenewals.push(deferred)
        return deferred.promise
      }
      return 0
    })

    await startupPendingAcrossReacquisition(task)
    expect(task).toHaveBeenCalledTimes(1)

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(renewCalls).toBe(2)

    await vi.advanceTimersByTimeAsync(LOCK_TTL_MS)
    const callsBeforeStaleReply = renewCalls
    staleResolved = true
    staleRenewal.resolve(1)
    await vi.advanceTimersByTimeAsync(0)

    expect(renewCalls).toBeGreaterThan(callsBeforeStaleReply)
    expect(task).toHaveBeenCalledTimes(1)

    for (const pending of pendingIntervalRenewals) pending.resolve(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('retries once when a stale renewal reply triggers a fresh renewal that confirms ownership', async () => {
    const firstStartup = createDeferred()
    const staleRenewal = createDeferred<number>()
    const task = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstStartup.promise)
      .mockResolvedValue(undefined)

    let renewCalls = 0
    redisMock.eval.mockImplementation(async (script: string) => {
      if (!script.includes('PEXPIRE')) return 1
      renewCalls += 1
      if (renewCalls === 1) return 0
      if (renewCalls === 2) return staleRenewal.promise
      return 1
    })

    await startupPendingAcrossReacquisition(task)
    expect(task).toHaveBeenCalledTimes(1)

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(renewCalls).toBe(2)

    vi.setSystemTime(Date.now() + LOCK_TTL_MS)
    staleRenewal.resolve(1)
    await vi.advanceTimersByTimeAsync(0)

    expect(renewCalls).toBe(3)
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('invokes deferred startup with no async gap after the freshness check', async () => {
    const firstStartup = createDeferred()
    const renewal = createDeferred<number>()
    let leaseHolder: 'self' | 'standby' = 'self'
    const holdersAtInvocation: Array<'self' | 'standby'> = []
    const task = vi.fn<() => Promise<void>>(() => {
      holdersAtInvocation.push(leaseHolder)
      if (holdersAtInvocation.length === 1) return firstStartup.promise
      return Promise.resolve()
    })

    let renewCalls = 0
    redisMock.eval.mockImplementation(async (script: string) => {
      if (!script.includes('PEXPIRE')) return 1
      renewCalls += 1
      if (renewCalls === 1) return 0
      if (renewCalls === 2) return renewal.promise
      return leaseHolder === 'self' ? 1 : 0
    })

    await startupPendingAcrossReacquisition(task)
    expect(holdersAtInvocation).toEqual(['self'])

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(renewCalls).toBe(2)

    renewal.resolve(1)
    void Promise.resolve()
      .then(() => Promise.resolve())
      .then(() => {
        vi.setSystemTime(Date.now() + LOCK_TTL_MS)
        leaseHolder = 'standby'
      })
    await vi.advanceTimersByTimeAsync(0)

    expect(holdersAtInvocation).toEqual(['self', 'self'])
  })

  it('reconfirms and cancels if a queued microtask expires the lease before dispatch resumes', async () => {
    const firstStartup = createDeferred()
    const renewal = createDeferred<number>()
    let leaseHolder: 'self' | 'standby' = 'self'
    const holdersAtInvocation: Array<'self' | 'standby'> = []
    const task = vi.fn<() => Promise<void>>(() => {
      holdersAtInvocation.push(leaseHolder)
      if (holdersAtInvocation.length === 1) return firstStartup.promise
      return Promise.resolve()
    })

    let renewCalls = 0
    redisMock.eval.mockImplementation(async (script: string) => {
      if (!script.includes('PEXPIRE')) return 1
      renewCalls += 1
      if (renewCalls === 1) return 0
      if (renewCalls === 2) return renewal.promise
      return leaseHolder === 'self' ? 1 : 0
    })

    await startupPendingAcrossReacquisition(task)
    expect(holdersAtInvocation).toEqual(['self'])

    firstStartup.reject(new Error('startup failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(renewCalls).toBe(2)

    renewal.resolve(1)
    void Promise.resolve().then(() => {
      vi.setSystemTime(Date.now() + LOCK_TTL_MS)
      leaseHolder = 'standby'
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(renewCalls).toBe(3)
    expect(holdersAtInvocation).toEqual(['self'])
  })

  it('keeps a synchronously throwing task retryable on the next leadership win', async () => {
    let attempts = 0
    const task = vi.fn<() => Promise<void> | void>(() => {
      attempts += 1
      if (attempts === 1) throw new Error('sync startup failure')
      return Promise.resolve()
    })
    queueRenewResponses([0, 1])

    await startupPendingAcrossReacquisition(task)

    expect(task).toHaveBeenCalledTimes(2)
  })
})
