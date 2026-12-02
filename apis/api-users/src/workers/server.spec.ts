import { Worker } from 'bullmq'

import { queue } from './email/queue'
import { runIfLeader } from './lib/leader'
import { startWorkers } from './server'

const controlled = vi.hoisted(() => ({
  close: vi.fn().mockResolvedValue(undefined),
  release: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('bullmq', () => ({
  Worker: vi.fn(function () {
    return { close: controlled.close }
  })
}))
vi.mock('./email', () => ({ service: vi.fn(), queueName: 'synthetic-email' }))
vi.mock('./email/queue', () => ({
  queue: {
    close: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined)
  }
}))
vi.mock('./lib/leader', () => ({ runIfLeader: vi.fn() }))

describe('Users worker lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('retains development email work and closes the worker and producer', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const stop = await startWorkers()
    expect(Worker).toHaveBeenCalledWith(
      'synthetic-email',
      expect.any(Function),
      expect.any(Object)
    )
    await stop()
    expect(controlled.close).toHaveBeenCalledWith(true)
    expect(queue.close).toHaveBeenCalledOnce()
  })

  it('uses host-owned leader cleanup without starting a late worker after shutdown', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    let becomeLeader!: () => Promise<void> | void
    vi.mocked(runIfLeader).mockImplementation(async (task, options) => {
      becomeLeader = task
      options?.registerShutdown?.(controlled.release)
    })
    const stop = await startWorkers()
    await stop()
    await becomeLeader()
    expect(Worker).not.toHaveBeenCalled()
    expect(controlled.release).toHaveBeenCalledOnce()
    expect(queue.close).toHaveBeenCalledOnce()
  })
})
