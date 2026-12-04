/**
 * Minimal concurrency limiter: at most `limit` tasks run at once, extra
 * tasks queue in submission order.
 *
 * Do not call a limiter from inside a task it is already running: once every
 * slot holds such a task, the inner calls wait on slots that never free up.
 */
export function createConcurrencyLimiter(limit: number) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(
      `createConcurrencyLimiter requires a finite positive integer, got ${limit}`
    )
  }
  let active = 0
  const queue: Array<() => void> = []

  function next(): void {
    if (active >= limit) return
    const run = queue.shift()
    if (run == null) return
    active++
    run()
  }

  return async function withLimit<T>(task: () => Promise<T>): Promise<T> {
    await new Promise<void>((resolve) => {
      queue.push(resolve)
      next()
    })

    try {
      return await task()
    } finally {
      active--
      next()
    }
  }
}
