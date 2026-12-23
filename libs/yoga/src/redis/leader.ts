import os from 'node:os'

import Redis from 'ioredis'
import type { Logger } from 'pino'

import { connection } from './connection'
import type { RedisConnectionConfig } from './connection'

type RunIfLeaderBaseOptions = {
  lockKey: string
  lockTtlMs?: number
  contend?: boolean
  contendDelayMs?: number
  logger?: Logger
}

export type RunIfLeaderOptions = RunIfLeaderBaseOptions &
  (
    | {
        onLeadershipLoss: 'shutdown'
        onLeadershipLossShutdown: () => Promise<void> | void
      }
    | { onLeadershipLoss?: 'contend' | 'exit' }
  )

type OwnershipDeadline = {
  monotonicDeadline: number
  wallDeadline: number
}

const DEFAULT_LOCK_TTL_MS = 60_000
const DEFAULT_CONTEND = true
const DEFAULT_CONTEND_DELAY_MS = 10_000

export async function runIfLeader(
  task: () => Promise<void> | void,
  options: RunIfLeaderOptions
): Promise<void> {
  const lockKey = options.lockKey
  const lockTtlMs = options.lockTtlMs ?? DEFAULT_LOCK_TTL_MS
  const contend = options.contend ?? DEFAULT_CONTEND
  const contendDelayMs = options.contendDelayMs ?? DEFAULT_CONTEND_DELAY_MS
  const logger = options.logger
  const onLeadershipLoss = options.onLeadershipLoss ?? 'contend'
  const renewIntervalMs = Math.floor(lockTtlMs / 2)

  const isUrlConfig = (cfg: RedisConnectionConfig): cfg is { url: string } =>
    'url' in cfg

  const commonRedisOptions = {
    retryStrategy: (retryCount: number) => {
      const delayMs = Math.min(retryCount * 1000, 30_000)
      logger?.warn({ retryCount, delayMs }, 'redis retrying connection')
      return delayMs
    },
    reconnectOnError: (err: Error) => {
      const message = err.message ?? ''
      const shouldReconnect =
        message.includes('READONLY') ||
        message.includes('ETIMEDOUT') ||
        message.includes('ECONNRESET') ||
        message.includes('EPIPE')
      if (shouldReconnect) {
        logger?.warn({ error: err }, 'redis reconnectOnError triggered')
      }
      return shouldReconnect
    }
  }

  const redis = isUrlConfig(connection)
    ? new Redis(connection.url, commonRedisOptions)
    : new Redis({
        host: connection.host,
        port: connection.port,
        ...commonRedisOptions
      })

  redis.on('error', (error) => {
    logger?.error({ error }, 'redis client error')
  })
  redis.on('connect', () => {
    const details = isUrlConfig(connection)
      ? { url: connection.url }
      : { host: connection.host, port: connection.port }
    logger?.info(details, 'redis client connected')
  })
  redis.on('reconnecting', (delayMs: number) => {
    logger?.warn({ delayMs }, 'redis client reconnecting')
  })
  redis.on('end', () => {
    logger?.warn('redis client connection closed')
  })
  const instanceId = `${os.hostname()}:${process.pid}:${Math.random()
    .toString(36)
    .slice(2)}`

  let resolveLeaderTaskRan: () => void = () => undefined
  const leaderTaskRan = new Promise<void>((resolve) => {
    resolveLeaderTaskRan = resolve
  })

  let isLeader = false
  let leaseGeneration = 0
  let taskHasRun = false
  let renewInterval: NodeJS.Timeout | undefined
  let contendInterval: NodeJS.Timeout | undefined

  const renewScript = `
    if redis.call('GET', KEYS[1]) == ARGV[1] then
      return redis.call('PEXPIRE', KEYS[1], ARGV[2])
    else
      return 0
    end
  `

  const releaseScript = `
    if redis.call('GET', KEYS[1]) == ARGV[1] then
      return redis.call('DEL', KEYS[1])
    else
      return 0
    end
  `

  const stopRenewal = (): void => {
    if (renewInterval != null) clearInterval(renewInterval)
    renewInterval = undefined
  }

  const renewLock = async (): Promise<number> =>
    (await redis.eval(
      renewScript,
      1,
      lockKey,
      instanceId,
      String(lockTtlMs)
    )) as number

  const startRenewal = (): void => {
    renewInterval = setInterval(() => {
      void (async () => {
        try {
          const result = await renewLock()
          if (result === 0) {
            if (isLeader) logger?.warn({ lockKey }, 'lost leader lock')
            isLeader = false
            stopRenewal()
            await handleLeadershipLoss()
          }
        } catch (error) {
          logger?.error({ error }, 'failed to renew leader lock')
        }
      })()
    }, renewIntervalMs)
  }

  const handleLeadershipLoss = async (): Promise<void> => {
    try {
      if (onLeadershipLoss === 'exit') {
        logger?.warn({ lockKey }, 'exiting due to leadership loss')
        await release()
        process.exit()
      }

      if (options.onLeadershipLoss === 'shutdown') {
        logger?.info(
          { lockKey },
          'running shutdown hook due to leadership loss'
        )
        try {
          await options.onLeadershipLossShutdown()
        } catch (error) {
          logger?.error({ error }, 'shutdown hook failed after leadership loss')
        }
        await release()
        return
      }

      startContending()
    } catch (error) {
      logger?.error({ error }, 'failed to handle leadership loss')
    }
  }

  const waitForNextRenewal = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, renewIntervalMs))

  const isRenewingLease = (generation: number): boolean =>
    isLeader && generation === leaseGeneration && renewInterval != null

  const isBeforeDeadline = (deadline: OwnershipDeadline): boolean =>
    performance.now() < deadline.monotonicDeadline &&
    Date.now() < deadline.wallDeadline

  const confirmLeaseOwnership = async (
    generation: number
  ): Promise<OwnershipDeadline | undefined> => {
    while (isRenewingLease(generation)) {
      const deadline: OwnershipDeadline = {
        monotonicDeadline: performance.now() + lockTtlMs,
        wallDeadline: Date.now() + lockTtlMs
      }
      try {
        const renewed = (await renewLock()) !== 0
        if (!renewed || !isRenewingLease(generation)) return undefined
        if (isBeforeDeadline(deadline)) return deadline
        logger?.warn(
          { lockKey, lockTtlMs },
          'leader lock renewal reply arrived after lease deadline; reconfirming'
        )
      } catch (error) {
        logger?.error({ error }, 'failed to verify leader lock before retry')
        if (!isRenewingLease(generation)) return undefined
        await waitForNextRenewal()
      }
    }
    return undefined
  }

  let inFlightTaskRun: Promise<void> | undefined
  const startTaskRun = (): Promise<void> => {
    let resolveRun: () => void = () => undefined
    const run = new Promise<void>((resolve) => {
      resolveRun = resolve
    })
    inFlightTaskRun = run
    try {
      const result = task()
      void Promise.resolve(result)
        .then(
          () => {
            taskHasRun = true
          },
          (error: unknown) => {
            logger?.error({ error }, 'leader task execution failed')
          }
        )
        .finally(() => {
          if (inFlightTaskRun === run) inFlightTaskRun = undefined
          resolveRun()
        })
    } catch (error) {
      logger?.error({ error }, 'leader task execution failed')
      if (inFlightTaskRun === run) inFlightTaskRun = undefined
      resolveRun()
    }
    return run
  }
  const runTaskOnce = async (generation: number): Promise<void> => {
    if (taskHasRun) return
    const earlierRun = inFlightTaskRun
    if (earlierRun == null) return startTaskRun()
    await earlierRun
    while (!taskHasRun && isRenewingLease(generation)) {
      const confirmed = await confirmLeaseOwnership(generation)
      if (confirmed == null || taskHasRun || !isRenewingLease(generation)) {
        return
      }
      if (!isBeforeDeadline(confirmed)) continue
      if (inFlightTaskRun != null) {
        await inFlightTaskRun
        continue
      }
      return startTaskRun()
    }
  }

  const becomeLeader = async (): Promise<void> => {
    if (isLeader) return
    isLeader = true
    leaseGeneration += 1
    const generation = leaseGeneration
    if (contendInterval != null) clearInterval(contendInterval)
    contendInterval = undefined
    logger?.info(
      { lockKey, instanceId },
      'acquired leader lock; initializing workers'
    )
    startRenewal()
    await runTaskOnce(generation)
    if (taskHasRun || generation === leaseGeneration) resolveLeaderTaskRan()
  }

  const tryAcquire = async (): Promise<void> => {
    try {
      const setResult = await redis.set(
        lockKey,
        instanceId,
        'PX',
        lockTtlMs,
        'NX'
      )
      if (setResult === 'OK') await becomeLeader()
    } catch (error) {
      logger?.error({ error }, 'error attempting to acquire leader lock')
    }
  }

  const startContending = (): void => {
    if (!contend || contendInterval != null) return
    logger?.info(
      { lockKey, delayMs: contendDelayMs },
      'contending for leader lock'
    )
    contendInterval = setInterval(() => {
      void tryAcquire()
    }, contendDelayMs)
  }

  const release = async (): Promise<void> => {
    try {
      stopRenewal()
      if (contendInterval != null) clearInterval(contendInterval)
      contendInterval = undefined
      if (isLeader) await redis.eval(releaseScript, 1, lockKey, instanceId)
    } catch (error) {
      logger?.error({ error }, 'failed to release leader lock')
    } finally {
      await redis.quit()
    }
  }

  const onExit = async (): Promise<void> => {
    await release()
    process.exit()
  }
  process.once('SIGINT', () => {
    void onExit()
  })
  process.once('SIGTERM', () => {
    void onExit()
  })
  process.once('beforeExit', () => {
    void release()
  })

  const setResult = await redis.set(lockKey, instanceId, 'PX', lockTtlMs, 'NX')
  if (setResult === 'OK') {
    await becomeLeader()
    return
  }

  if (contend) {
    startContending()
    return leaderTaskRan
  }

  logger?.info(
    { lockKey },
    'another instance holds the leader lock; not contending'
  )
  await redis.quit()
}
