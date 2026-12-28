import { randomUUID } from 'crypto'

import { queue } from '../../workers/email/queue'

const DAY_MS = 24 * 60 * 60 * 1000

export const CODE_LIFETIME_MS = DAY_MS
export const MAX_ATTEMPTS_PER_CODE = 5
export const MAX_CODES_PER_EMAIL = 10
export const CODE_REQUEST_WINDOW_MS = DAY_MS
export const SENDING_TIMEOUT_MS = 10 * 1000

const KEY_PREFIX = 'api-users:email-verification'

const DELETE_IF_EQUAL =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0"

export type AttemptSource = 'owner' | 'other'

export interface IssuedCode {
  userId: string
  issuedAt: number
}

export interface Reservation {
  key: string
  id: string
}

export interface SendingClaim {
  userId: string
  id: string
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isCodeExpired({ issuedAt }: IssuedCode): boolean {
  return Date.now() - issuedAt >= CODE_LIFETIME_MS
}

export async function reserveCodeRequest(
  email: string
): Promise<Reservation | null> {
  return await reserve(
    `${KEY_PREFIX}:requests:${normalizeEmail(email)}`,
    MAX_CODES_PER_EMAIL,
    CODE_REQUEST_WINDOW_MS
  )
}

export async function reserveAttempt(
  code: IssuedCode,
  source: AttemptSource
): Promise<Reservation | null> {
  return await reserve(
    `${codeKey(code)}:attempts:${source}`,
    MAX_ATTEMPTS_PER_CODE,
    CODE_LIFETIME_MS
  )
}

export async function releaseReservation({
  key,
  id
}: Reservation): Promise<void> {
  const client = await queue.client
  await client.zrem(key, id)
}

export async function claimCode(code: IssuedCode): Promise<boolean> {
  const client = await queue.client
  const result = await client.set(
    `${codeKey(code)}:used`,
    '1',
    'PX',
    CODE_LIFETIME_MS,
    'NX'
  )
  return result === 'OK'
}

export async function releaseCode(code: IssuedCode): Promise<void> {
  const client = await queue.client
  await client.del(`${codeKey(code)}:used`)
}

export async function claimSending(
  userId: string
): Promise<SendingClaim | null> {
  const client = await queue.client
  const claim = { userId, id: randomUUID() }
  const result = await client.set(
    sendingKey(userId),
    claim.id,
    'PX',
    SENDING_TIMEOUT_MS,
    'NX'
  )
  return result === 'OK' ? claim : null
}

export async function releaseSending({
  userId,
  id
}: SendingClaim): Promise<void> {
  const client = await queue.client
  await client.eval(DELETE_IF_EQUAL, 1, sendingKey(userId), id)
}

function sendingKey(userId: string): string {
  return `${KEY_PREFIX}:sending:${userId}`
}

function codeKey({ userId, issuedAt }: IssuedCode): string {
  return `${KEY_PREFIX}:code:${userId}:${issuedAt}`
}

async function reserve(
  key: string,
  limit: number,
  windowMs: number
): Promise<Reservation | null> {
  const client = await queue.client
  const reservation = { key, id: randomUUID() }
  const now = Date.now()
  const results = await client
    .multi()
    .zremrangebyscore(key, '-inf', now - windowMs)
    .zadd(key, now, reservation.id)
    .pexpire(key, windowMs)
    .zcard(key)
    .exec()
  const [error, count] = results?.[3] ?? []
  if (error != null) throw error
  if (typeof count !== 'number')
    throw new Error('Email verification count is unavailable')
  if (count <= limit) return reservation

  await releaseReservation(reservation)
  return null
}
