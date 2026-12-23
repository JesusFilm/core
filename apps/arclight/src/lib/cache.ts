import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib'

import { Redis } from 'ioredis'

import { logger as parentLogger } from '../logger'

// Create a Redis-specific child logger
const logger = parentLogger.child({ module: 'redis' })

const gzip = promisify(gzipCallback)
const gunzip = promisify(gunzipCallback)

/**
 * Cache Flow
 * 1. Read the entry. Each key holds one gzipped copy of the data, with the
 *    time it stays fresh until, and lives for STALE_TTL.
 * 2. If it is still fresh, return it.
 * 3. If it is stale:
 *    - Return the stale data immediately
 *    - Refresh in background
 * 4. If there is no entry:
 *    - Fetch fresh data
 *    - Cache it
 *    - Return fresh data
 *
 * Responses such as media-components with expand=languageIds run to several
 * MB of JSON, so one compressed copy per key keeps Redis well under its
 * memory limit. Keys used to hold plain JSON plus a separate `:stale` copy.
 * Until those copies expire, a key with no compressed entry still serves its
 * `:stale` copy, as older releases did.
 */

export const connection = {
  host: process.env.REDIS_URL ?? 'localhost',
  port: process.env.REDIS_PORT != null ? Number(process.env.REDIS_PORT) : 6379,
  connectTimeout: 5000, // 5 second connection timeout
  maxRetriesPerRequest: 2,
  retryStrategy(times: number) {
    if (times > 3) {
      logger.error('Max retries reached, giving up')
      return null // stop retrying after 3 attempts
    }
    const delay = Math.min(times * 200, 1000)
    return delay // exponential backoff with max 1s
  }
}

const redis = new Redis(connection)

redis.on('error', (err) => {
  logger.error({ error: err }, 'Redis connection error')
})

// Cache configuration
const DEFAULT_TTL = 3600 * 4 // 4 hours for main cache
const STALE_TTL = 3600 * 72 // 3 days for stale
const REDIS_OP_TIMEOUT = 3000 // 3 second operation timeout
const REFRESH_LOCK_TTL = 30 // 30 seconds lock TTL

interface CacheEntry<T> {
  /** Epoch ms after which the data is stale and gets refreshed. */
  freshUntil: number
  data: T
}

// Every gzip stream starts with these two bytes. A value without them is
// plain JSON written before entries were compressed.
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b])

function isCompressed(value: Buffer): boolean {
  return value.subarray(0, 2).equals(GZIP_MAGIC)
}

async function readValue(key: string): Promise<Buffer | null> {
  return await Promise.race([
    redis.getBuffer(key),
    new Promise<null>((_, reject) =>
      setTimeout(() => reject(new Error('Redis get timeout')), REDIS_OP_TIMEOUT)
    )
  ])
}

async function getFromCache<T>(key: string): Promise<CacheEntry<T> | null> {
  try {
    const value = await readValue(key)
    if (value == null || !isCompressed(value)) return null
    return JSON.parse((await gunzip(value)).toString('utf8'))
  } catch (err) {
    logger.error({ error: err, key }, 'Failed to get key from cache')
    return null
  }
}

/**
 * The plain-JSON `:stale` copy an older release wrote for this key. They are
 * no longer written, so remove this once STALE_TTL has passed since this
 * release shipped.
 */
async function getLegacyStale<T>(key: string): Promise<T | null> {
  try {
    const value = await readValue(`${key}:stale`)
    if (value == null || isCompressed(value)) return null
    return JSON.parse(value.toString('utf8'))
  } catch (err) {
    logger.error({ error: err, key }, 'Failed to get legacy stale copy')
    return null
  }
}

async function writeEntry<T>(
  key: string,
  data: T,
  freshSeconds: number,
  ttlSeconds: number
): Promise<void> {
  const entry: CacheEntry<T> = {
    freshUntil: Date.now() + freshSeconds * 1000,
    data
  }
  await redis.set(key, await gzip(JSON.stringify(entry)), 'EX', ttlSeconds)
}

async function setInCache<T>(key: string, data: T): Promise<void> {
  try {
    // Leave any older `:stale` copy in place: tasks still on the previous
    // release fall back to it during a rollout, and it expires on its own.
    await writeEntry(key, data, DEFAULT_TTL, STALE_TTL)
  } catch (error) {
    logger.error({ error, key }, 'Failed to set key in cache')
    throw error // Propagate error for better handling upstream
  }
}

async function acquireLock(key: string): Promise<boolean> {
  try {
    const lockKey = `${key}:lock`
    const result = await redis.set(lockKey, '1', 'EX', REFRESH_LOCK_TTL, 'NX')
    return result === 'OK'
  } catch (err) {
    logger.error({ error: err }, 'Failed to acquire lock')
    return false
  }
}

async function refreshCacheInBackground<T>(
  key: string,
  fetchFn: () => Promise<T>
): Promise<void> {
  // Try to acquire lock first
  const lockAcquired = await acquireLock(key)
  if (!lockAcquired) {
    logger.debug({ key }, 'Refresh already in progress for key')
    return
  }

  try {
    const newData = await fetchFn()
    await setInCache(key, newData)
    logger.debug({ key }, 'Successfully refreshed cache for key')
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'Unknown error', key },
      'Background refresh failed for key'
    )
  }
  // Lock will auto-expire after REFRESH_LOCK_TTL seconds
}

export interface CacheOptions {
  bypass?: boolean
}

export async function getWithStaleCache<T>(
  key: string,
  fetchFn: () => Promise<T>,
  options?: CacheOptions
): Promise<T> {
  if (options?.bypass) {
    logger.debug({ key }, 'Cache bypass enabled, fetching fresh data')
    const fresh = await fetchFn()
    try {
      await setInCache(key, fresh)
    } catch (cacheError) {
      logger.error(
        {
          error:
            cacheError instanceof Error ? cacheError.message : 'Unknown error',
          key
        },
        'Failed to cache fresh data after bypass for key'
      )
    }
    return fresh
  }

  try {
    const cached = await getFromCache<T>(key)
    if (cached != null) {
      if (Date.now() >= cached.freshUntil) {
        // Stale: serve it and refresh in the background without blocking
        void refreshCacheInBackground(key, fetchFn)
      }
      return cached.data
    }

    const legacyStale = await getLegacyStale<T>(key)
    if (legacyStale != null) {
      void refreshCacheInBackground(key, fetchFn)
      return legacyStale
    }

    // No cache hit - fetch fresh data
    const fresh = await fetchFn()
    try {
      await setInCache(key, fresh)
    } catch (cacheError) {
      logger.error(
        {
          error:
            cacheError instanceof Error ? cacheError.message : 'Unknown error',
          key
        },
        'Failed to cache fresh data for key'
      )
      // Continue since we still have the fresh data to return
    }
    return fresh
  } catch (error) {
    logger.error(
      {
        error: error instanceof Error ? error.message : 'Unknown error',
        key
      },
      'Error retrieving from cache for key'
    )
    return await fetchFn()
  }
}

/**
 * Strict cache: Only returns fresh cache, never stale, and always fetches fresh if expired.
 * TTL is short (default 30s) and configurable.
 */
export async function getWithStrictCache<T>(
  key: string,
  fetchFn: () => Promise<T>,
  ttlSeconds: number = 30,
  options?: CacheOptions
): Promise<T> {
  if (options?.bypass) {
    logger.debug({ key }, 'Cache bypass enabled, fetching fresh data (strict)')
    const fresh = await fetchFn()
    try {
      await writeEntry(key, fresh, ttlSeconds, ttlSeconds)
    } catch (cacheError) {
      logger.error(
        {
          error:
            cacheError instanceof Error ? cacheError.message : 'Unknown error',
          key
        },
        'Failed to cache fresh data after bypass for key'
      )
    }
    return fresh
  }

  try {
    const cached = await getFromCache<T>(key)
    if (cached != null) {
      return cached.data
    }
    const fresh = await fetchFn()
    try {
      await writeEntry(key, fresh, ttlSeconds, ttlSeconds)
    } catch (cacheError) {
      logger.error(
        {
          error:
            cacheError instanceof Error ? cacheError.message : 'Unknown error',
          key
        },
        'Failed to cache fresh data for key'
      )
      // Continue since we still have the fresh data to return
    }
    return fresh
  } catch (error) {
    logger.error(
      {
        error: error instanceof Error ? error.message : 'Unknown error',
        key
      },
      'Error retrieving from strict cache for key'
    )
    return await fetchFn()
  }
}

// Bump when a release must not read entries written by an earlier one. They are
// left in Redis and expire on their own.
const CACHE_KEY_VERSION = 'v2'

/**
 * Builds the cache key for one response. `parts` must hold everything the
 * cached data depends on. Each value is hashed whole together with its name,
 * so different requests never share an entry.
 *
 * @param name - Stays readable in the key. Keys for one media component include
 *   its id here, so its entries can be found by prefix.
 */
export function generateCacheKey(
  name: string,
  parts: Record<
    string,
    string | number | boolean | readonly string[] | null | undefined
  >
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(parts))
    .digest('hex')
  return `arclight:${CACHE_KEY_VERSION}:${name}:${digest}`
}
