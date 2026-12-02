import {
  type EventLoopUtilization,
  PerformanceObserver,
  constants,
  monitorEventLoopDelay,
  performance
} from 'node:perf_hooks'

import type { Logger } from 'pino'

// Logs what the Node runtime is doing so latency spikes in traces can be
// matched to their cause. api-languages traces show multi-second gaps inside
// the process (Prisma ops started, no SQL sent, nothing else in flight) that
// per-minute CPU and memory averages cannot explain. These logs answer the
// open question: was the event loop blocked, and was it garbage collection?
//
// Three kinds of log line, all under the `runtime` key:
// - 'event loop stalled' (warn) as soon as a stall ends, with its start time,
//   so it can be lined up against trace timestamps.
// - 'long garbage collection pause' (warn) for each GC pause over the
//   threshold, also with its start time.
// - 'runtime metrics' (info) once per summary interval: event loop delay
//   percentiles, utilization, stall and GC totals, and memory.

export interface RuntimeMetricsOptions {
  logger: Pick<Logger, 'info' | 'warn'>
  /** How often to log the summary line. */
  summaryIntervalMs?: number
  /** How often the stall detector checks the event loop. */
  stallCheckIntervalMs?: number
  /** Log a stall when the loop was blocked at least this long. */
  stallThresholdMs?: number
  /** Log a GC pause on its own when it took at least this long. */
  longGcThresholdMs?: number
  /** Monotonic clock in ms. Injectable for tests. */
  now?: () => number
}

const HISTOGRAM_RESOLUTION_MS = 20
const BYTES_PER_MB = 1024 * 1024

const GC_KIND_NAMES: Record<number, string> = {
  [constants.NODE_PERFORMANCE_GC_MINOR]: 'minor',
  [constants.NODE_PERFORMANCE_GC_MAJOR]: 'major',
  [constants.NODE_PERFORMANCE_GC_INCREMENTAL]: 'incremental',
  [constants.NODE_PERFORMANCE_GC_WEAKCB]: 'weakcb'
}

interface PauseTotals {
  count: number
  totalMs: number
  maxMs: number
}

function emptyTotals(): PauseTotals {
  return { count: 0, totalMs: 0, maxMs: 0 }
}

function addPause(totals: PauseTotals, durationMs: number): void {
  totals.count += 1
  totals.totalMs += durationMs
  totals.maxMs = Math.max(totals.maxMs, durationMs)
}

function roundTotals(totals: PauseTotals): PauseTotals {
  return {
    count: totals.count,
    totalMs: Math.round(totals.totalMs),
    maxMs: Math.round(totals.maxMs)
  }
}

function toMb(bytes: number): number {
  return Math.round(bytes / BYTES_PER_MB)
}

function gcKindName(detail: unknown): string {
  const kind = (detail as { kind?: number } | null)?.kind
  if (kind == null) return 'unknown'
  return GC_KIND_NAMES[kind] ?? 'unknown'
}

/**
 * Starts logging event loop stalls, long GC pauses and a periodic runtime
 * summary. Timers are unref'd so they never keep the process alive.
 * Returns a function that stops everything.
 */
export function startRuntimeMetrics({
  logger,
  summaryIntervalMs = 60_000,
  stallCheckIntervalMs = 100,
  stallThresholdMs = 200,
  longGcThresholdMs = 100,
  now = () => performance.now()
}: RuntimeMetricsOptions): () => void {
  let stalls = emptyTotals()
  let gc = emptyTotals()
  let majorGc = emptyTotals()

  // Stall detector: a timer that should fire every stallCheckIntervalMs. If
  // it fires late, the loop was blocked for the difference. This catches
  // single long stalls that a sampled histogram's p99 hides.
  let expectedAt = now() + stallCheckIntervalMs
  const stallTimer = setInterval(() => {
    const firedAt = now()
    const blockedMs = firedAt - expectedAt
    expectedAt = firedAt + stallCheckIntervalMs
    if (blockedMs < stallThresholdMs) return

    addPause(stalls, blockedMs)
    logger.warn(
      {
        runtime: {
          stallMs: Math.round(blockedMs),
          stallStartedAt: new Date(Date.now() - blockedMs).toISOString(),
          heapUsedMb: toMb(process.memoryUsage().heapUsed)
        }
      },
      'event loop stalled'
    )
  }, stallCheckIntervalMs)
  stallTimer.unref()

  const gcObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const kind = gcKindName(entry.detail)
      addPause(gc, entry.duration)
      if (kind === 'major') addPause(majorGc, entry.duration)
      if (entry.duration < longGcThresholdMs) continue

      logger.warn(
        {
          runtime: {
            gcKind: kind,
            gcMs: Math.round(entry.duration),
            gcStartedAt: new Date(
              performance.timeOrigin + entry.startTime
            ).toISOString()
          }
        },
        'long garbage collection pause'
      )
    }
  })
  gcObserver.observe({ entryTypes: ['gc'] })

  const delayHistogram = monitorEventLoopDelay({
    resolution: HISTOGRAM_RESOLUTION_MS
  })
  delayHistogram.enable()

  // The histogram records the full gap between its samples, so an idle loop
  // reads the sampling interval itself. Subtract it to report pure delay.
  function delayMs(nanoseconds: number): number {
    if (delayHistogram.count === 0) return 0
    return Math.max(
      0,
      Math.round(nanoseconds / 1e6 - HISTOGRAM_RESOLUTION_MS)
    )
  }

  let utilizationSince: EventLoopUtilization =
    performance.eventLoopUtilization()

  const summaryTimer = setInterval(() => {
    const utilization = performance.eventLoopUtilization(utilizationSince)
    utilizationSince = performance.eventLoopUtilization()
    const memory = process.memoryUsage()

    logger.info(
      {
        runtime: {
          eventLoopDelayMs: {
            p50: delayMs(delayHistogram.percentile(50)),
            p99: delayMs(delayHistogram.percentile(99)),
            max: delayMs(delayHistogram.max)
          },
          eventLoopUtilization:
            Math.round(utilization.utilization * 1000) / 1000,
          stalls: roundTotals(stalls),
          gc: { ...roundTotals(gc), major: roundTotals(majorGc) },
          heapUsedMb: toMb(memory.heapUsed),
          heapTotalMb: toMb(memory.heapTotal),
          externalMb: toMb(memory.external),
          rssMb: toMb(memory.rss)
        }
      },
      'runtime metrics'
    )

    delayHistogram.reset()
    stalls = emptyTotals()
    gc = emptyTotals()
    majorGc = emptyTotals()
  }, summaryIntervalMs)
  summaryTimer.unref()

  return () => {
    clearInterval(stallTimer)
    clearInterval(summaryTimer)
    gcObserver.disconnect()
    delayHistogram.disable()
  }
}
