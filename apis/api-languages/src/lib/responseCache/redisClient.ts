import Redis from 'ioredis'
import type { Logger } from 'pino'

import { connection } from '@core/yoga/redis/connection'

/**
 * The response cache's own Redis client, tuned to fail fast: a cache that
 * waits on Redis would make requests slower than having no cache at all.
 * With the offline queue off, commands sent while disconnected reject at
 * once, and the cache treats that as a miss.
 */
export function createResponseCacheRedis(logger: Logger): Redis {
  const options = {
    connectTimeout: 5000,
    commandTimeout: 1000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false
  }
  const client =
    'url' in connection
      ? new Redis(connection.url, options)
      : new Redis({ host: connection.host, port: connection.port, ...options })

  let lastLoggedAt = 0
  client.on('error', (error) => {
    const now = Date.now()
    if (now - lastLoggedAt < 60_000) return
    lastLoggedAt = now
    logger.warn({ error }, 'response cache redis connection error')
  })

  return client
}
