import { runIfLeader } from './leader'

const controlled = vi.hoisted(() => ({
  set: vi.fn(),
  eval: vi.fn().mockResolvedValue(1),
  quit: vi.fn().mockResolvedValue(undefined),
  disconnect: vi.fn()
}))
vi.mock('ioredis', () => ({
  default: vi.fn(function () {
    return { ...controlled, on: vi.fn() }
  })
}))

describe('Users host-owned leadership', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('releases the lock and scheduler once without registering process exit handlers', async () => {
    vi.useFakeTimers()
    controlled.set.mockResolvedValue('OK')
    const processSignal = vi.spyOn(process, 'once')
    let close!: () => Promise<void>
    const task = vi.fn()
    await runIfLeader(task, {
      registerShutdown: (stop) => {
        close = stop
      }
    })
    expect(task).toHaveBeenCalledOnce()
    expect(processSignal).not.toHaveBeenCalled()
    await Promise.all([close(), close()])
    await vi.advanceTimersByTimeAsync(120000)
    expect(controlled.quit).toHaveBeenCalledOnce()
    expect(controlled.eval).toHaveBeenCalledOnce()
  })

  it('does not start work or a contender when shutdown wins an acquisition race', async () => {
    vi.useFakeTimers()
    let acquired!: (value: string) => void
    controlled.set.mockReturnValue(
      new Promise<string>((resolve) => {
        acquired = resolve
      })
    )
    let close!: () => Promise<void>
    const task = vi.fn()
    const starting = runIfLeader(task, {
      registerShutdown: (stop) => {
        close = stop
      }
    })
    await close()
    acquired('OK')
    await starting
    await vi.advanceTimersByTimeAsync(120000)
    expect(task).not.toHaveBeenCalled()
    expect(controlled.quit).toHaveBeenCalledOnce()
  })

  it('bounds leader cleanup when Redis stops answering', async () => {
    vi.useFakeTimers()
    controlled.set.mockResolvedValue('OK')
    controlled.eval.mockImplementationOnce(() => new Promise(() => undefined))
    let close!: () => Promise<void>
    await runIfLeader(vi.fn(), {
      registerShutdown: (stop) => {
        close = stop
      }
    })
    const closing = close()
    await vi.advanceTimersByTimeAsync(5000)
    await closing
    expect(controlled.disconnect).toHaveBeenCalledOnce()
  })
})
