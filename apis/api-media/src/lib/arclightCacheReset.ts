import { Redis } from 'ioredis'

import { logger } from '../logger'
import { connection } from '../workers/lib/connection'

// Arclight keeps its responses in the Redis cluster it shares with api-media.
// `expand=contains` nests a child's downloads in its parent's entry, so the
// keys holding a given Download cannot be derived from its media component;
// clear every response family that can carry a size instead.
const KEY_PATTERNS = ['media-component*', 'agents:*']

// Rate-limit counters (apps/arclight/src/lib/agents/rateLimit.ts) share the
// agents prefix but are not cached responses.
const RATE_LIMIT_PREFIX = 'agents:rl:'

const SCAN_COUNT = 1000

/**
 * Deletes Arclight's cached media responses so the next request reads current
 * Download sizes, and returns how many keys were removed. Throws when Redis is
 * unreachable: the caller must know that old sizes are still being served.
 */
export async function resetArclightMediaCache(): Promise<number> {
  const redis = new Redis({
    ...connection,
    connectTimeout: 5000,
    maxRetriesPerRequest: 2
  })
  redis.on('error', (error) => {
    logger.error({ error }, 'Arclight cache reset: Redis connection error')
  })

  try {
    let removed = 0
    for (const pattern of KEY_PATTERNS) {
      let cursor = '0'
      do {
        const [nextCursor, matches] = await redis.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          SCAN_COUNT
        )
        cursor = nextCursor
        const keys = matches.filter((key) => !key.startsWith(RATE_LIMIT_PREFIX))
        if (keys.length > 0) removed += await redis.unlink(...keys)
      } while (cursor !== '0')
    }
    return removed
  } finally {
    redis.disconnect()
  }
}
