import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib'

import type { Cache } from '@graphql-yoga/plugin-response-cache'
import type { ExecutionResult } from 'graphql'
import type Redis from 'ioredis'
import type { Logger } from 'pino'

export const RESPONSE_CACHE_KEY_PREFIX = 'api-languages:response-cache:'

/** Responses live this long unless a type or coordinate sets its own TTL. */
export const DEFAULT_RESPONSE_CACHE_TTL_MS = 60 * 60 * 1000

const gzip = promisify(gzipCallback)
const gunzip = promisify(gunzipCallback)

const DEL_BATCH_SIZE = 500
const LOG_INTERVAL_MS = 60_000

export function responseKey(id: string): string {
  return `${RESPONSE_CACHE_KEY_PREFIX}response:${id}`
}

export function typeKey(typename: string): string {
  return `${RESPONSE_CACHE_KEY_PREFIX}type:${typename}`
}

interface RedisResponseCacheOptions {
  redis: Redis
  logger: Logger
}

/**
 * A response cache in Redis, so it survives task replacements and is shared
 * by every task, unlike the in-memory cache it replaces.
 *
 * Why not @envelop/response-cache-redis: it indexes every entity in sets that
 * never expire, and whole-type invalidation runs KEYS. This Redis is shared
 * with BullMQ and evicts only keys that have a TTL (volatile-lru), so sets
 * without a TTL would grow until Redis ran out of memory.
 *
 * Here every key has a TTL and a prefix:
 * - `response:<id>` holds the gzipped JSON result. Responses such as the full
 *   language list run to hundreds of KB and compress about 5x.
 * - `type:<Typename>` is a sorted set of the response ids that contain that
 *   type, scored by when each one expires. Expired members are trimmed on
 *   every write, and the set itself expires with its longest-lived member.
 *
 * Invalidation is per type, not per entity: a mutation that returns
 * Language 529 drops every cached response containing any Language. That
 * over-invalidates, but language data mutations are rare admin edits, and it
 * keeps a write to a handful of commands however many entities a response
 * holds.
 *
 * Redis failures never fail a request. A failed read is a miss, a failed
 * write or invalidation is skipped, and either is logged (at most once a
 * minute per operation).
 */
export function createRedisResponseCache({
  redis,
  logger
}: RedisResponseCacheOptions): Cache {
  const lastLoggedAt = new Map<string, number>()

  function logFailure(operation: string, error: unknown): void {
    const now = Date.now()
    const last = lastLoggedAt.get(operation) ?? 0
    if (now - last < LOG_INTERVAL_MS) return
    lastLoggedAt.set(operation, now)
    logger.warn({ error, operation }, 'response cache redis operation failed')
  }

  async function set(
    id: string,
    data: ExecutionResult,
    entities: Iterable<{ typename: string }>,
    ttl: number
  ): Promise<void> {
    const ttlMs = Number.isFinite(ttl) ? ttl : DEFAULT_RESPONSE_CACHE_TTL_MS
    if (ttlMs <= 0) return

    const now = Date.now()
    const expiresAt = now + ttlMs
    const typenames = new Set(Array.from(entities, ({ typename }) => typename))

    try {
      const value = await gzip(JSON.stringify(data))
      // One transaction, so the response is never stored without the type
      // indexes that let invalidation find it. A pipeline cut short by a
      // timeout or a dropped connection could apply the SET alone; Redis
      // discards a MULTI that never reaches EXEC.
      const transaction = redis.multi()
      transaction.set(responseKey(id), value, 'PX', ttlMs)
      for (const typename of typenames) {
        const key = typeKey(typename)
        transaction.zadd(key, expiresAt, id)
        transaction.zremrangebyscore(key, '-inf', now)
        // NX gives a new set its first TTL; GT then only ever extends it.
        transaction.pexpire(key, ttlMs, 'NX')
        transaction.pexpire(key, ttlMs, 'GT')
      }
      const results = await transaction.exec()
      const failed = results?.find(([error]) => error != null)
      if (failed != null) logFailure('set', failed[0])
    } catch (error) {
      logFailure('set', error)
    }
  }

  async function get(id: string): Promise<ExecutionResult | undefined> {
    try {
      const value = await redis.getBuffer(responseKey(id))
      if (value == null) return undefined
      return JSON.parse(
        (await gunzip(value)).toString('utf8')
      ) as ExecutionResult
    } catch (error) {
      logFailure('get', error)
      return undefined
    }
  }

  async function invalidateType(typename: string): Promise<void> {
    const key = typeKey(typename)
    // Move the index aside in one atomic step before reading it. A response
    // cached while this drains then lands in a fresh index that the next
    // invalidation finds, rather than being added to the snapshot and deleted
    // with the index while its response survives. RENAME keeps the TTL, so a
    // drain cut short still expires.
    const draining = `${key}:draining:${randomUUID()}`
    try {
      await redis.rename(key, draining)
    } catch (error) {
      if (error instanceof Error && /no such key/i.test(error.message)) return
      throw error
    }
    const ids = await redis.zrange(draining, 0, -1)
    const keys = [...ids.map(responseKey), draining]
    for (let start = 0; start < keys.length; start += DEL_BATCH_SIZE) {
      await redis.del(...keys.slice(start, start + DEL_BATCH_SIZE))
    }
  }

  async function invalidate(
    entities: Iterable<{ typename: string }>
  ): Promise<void> {
    const typenames = new Set(Array.from(entities, ({ typename }) => typename))

    try {
      for (const typename of typenames) await invalidateType(typename)
    } catch (error) {
      logFailure('invalidate', error)
    }
  }

  return { set, get, invalidate }
}
