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

function createDeferred(): {
  promise: Promise<void>
  reject: (error: Error) => void
} {
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<void>((_resolve, rejectPromise) => {
    reject = rejectPromise
  })
  return { promise, reject }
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
  task: () => Promise<void>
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
})
