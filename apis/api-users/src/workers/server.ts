import { Job, Worker } from 'bullmq'
import { Logger } from 'pino'

import { queue } from './email/queue'
import { connection } from './lib/connection'
import { runIfLeader } from './lib/leader'
import { logger } from './lib/logger'

function run({
  service,
  queueName
}: {
  service: (job: Job, logger?: Logger) => Promise<void>
  queueName: string
}): Worker {
  const worker = new Worker(queueName, job, {
    connection
  })

  async function job(job: Job): Promise<void> {
    const childLogger = logger.child({
      queue: queueName,
      jobId: job.id
    })

    childLogger.info(`started job: ${job.name}`)
    await service(job, childLogger)
    childLogger.info(`finished job: ${job.name}`)
  }

  logger.info({ queue: queueName }, 'waiting for jobs')
  return worker
}

export async function startWorkers(): Promise<() => Promise<void>> {
  let closed = false
  let worker: Worker | undefined
  let releaseLeadership: (() => Promise<void>) | undefined
  const start = async () => {
    const email = await import(/* webpackChunkName: 'email' */ './email')
    if (!closed) worker = run(email)
  }
  if (process.env.NODE_ENV !== 'production') {
    await start()
  } else {
    void runIfLeader(start, {
      registerShutdown: (close) => {
        releaseLeadership = close
      }
    }).catch(() => logger.error({ event: 'worker_start_failed' }))
  }
  return async () => {
    closed = true
    await worker?.close(true)
    await releaseLeadership?.()
    await closeWorkerQueues()
  }
}

export async function closeWorkerQueues(): Promise<void> {
  await queue.disconnect()
  await queue.close()
}
