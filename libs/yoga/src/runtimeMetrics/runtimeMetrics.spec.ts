import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import { startRuntimeMetrics } from '.'

function createLogger() {
  return { info: vi.fn(), warn: vi.fn() }
}

function blockEventLoopFor(ms: number): void {
  vi.setSystemTime(Date.now() + ms)
}

describe('startRuntimeMetrics', () => {
  let stop: (() => void) | undefined

  afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
  })

  describe('stall detector', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    })

    it('logs a stall with its length and start time when a check fires late', () => {
      const logger = createLogger()
      stop = startRuntimeMetrics({ logger, now: () => Date.now() })

      const stallStartedAt = Date.now() + 100
      blockEventLoopFor(2100)
      vi.advanceTimersByTime(100)

      expect(logger.warn).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        {
          runtime: expect.objectContaining({
            stallMs: 2100,
            stallStartedAt: new Date(stallStartedAt).toISOString()
          })
        },
        'event loop stalled'
      )
    })

    it('stays quiet when checks fire on time or only slightly late', () => {
      const logger = createLogger()
      stop = startRuntimeMetrics({ logger, now: () => Date.now() })

      vi.advanceTimersByTime(1000)
      blockEventLoopFor(150)
      vi.advanceTimersByTime(100)

      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('counts stalls in the summary and resets them after each summary', () => {
      const logger = createLogger()
      stop = startRuntimeMetrics({
        logger,
        now: () => Date.now(),
        summaryIntervalMs: 1000
      })

      blockEventLoopFor(500)
      vi.advanceTimersByTime(100)
      blockEventLoopFor(300)
      vi.advanceTimersByTime(900)

      expect(logger.info).toHaveBeenCalledTimes(1)
      expect(logger.info).toHaveBeenLastCalledWith(
        {
          runtime: expect.objectContaining({
            stalls: { count: 2, totalMs: 800, maxMs: 500 },
            eventLoopDelayMs: {
              p50: expect.any(Number),
              p99: expect.any(Number),
              max: expect.any(Number)
            },
            eventLoopUtilization: expect.any(Number),
            gc: expect.objectContaining({ major: expect.any(Object) }),
            heapUsedMb: expect.any(Number),
            rssMb: expect.any(Number)
          })
        },
        'runtime metrics'
      )

      vi.advanceTimersByTime(1000)

      expect(logger.info).toHaveBeenLastCalledWith(
        {
          runtime: expect.objectContaining({
            stalls: { count: 0, totalMs: 0, maxMs: 0 }
          })
        },
        'runtime metrics'
      )
    })

    it('logs nothing after it is stopped', () => {
      const logger = createLogger()
      stop = startRuntimeMetrics({
        logger,
        now: () => Date.now(),
        summaryIntervalMs: 1000
      })
      stop()

      blockEventLoopFor(5000)
      vi.advanceTimersByTime(5000)

      expect(logger.warn).not.toHaveBeenCalled()
      expect(logger.info).not.toHaveBeenCalled()
    })
  })

  describe('event loop delay', () => {
    it('reports 0 for an idle loop', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
      const logger = createLogger()
      stop = startRuntimeMetrics({
        logger,
        now: () => Date.now(),
        summaryIntervalMs: 1000
      })

      vi.advanceTimersByTime(1000)

      expect(logger.info).toHaveBeenCalledWith(
        {
          runtime: expect.objectContaining({
            eventLoopDelayMs: { p50: 0, p99: 0, max: 0 }
          })
        },
        'runtime metrics'
      )
    })
  })

  describe('garbage collection', () => {
    it('logs a major GC pause over the threshold', async () => {
      setFlagsFromString('--expose-gc')
      const collectGarbage = runInNewContext('gc') as () => void
      const logger = createLogger()
      stop = startRuntimeMetrics({ logger, longGcThresholdMs: 0 })

      collectGarbage()

      await vi.waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          {
            runtime: {
              gcKind: 'major',
              gcMs: expect.any(Number),
              gcStartedAt: expect.any(String)
            }
          },
          'long garbage collection pause'
        )
      )
    })
  })
})
