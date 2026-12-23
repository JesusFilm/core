import { queue } from '../../workers/email/queue'

const DAY_MS = 24 * 60 * 60 * 1000

export const CODE_LIFETIME_MS = DAY_MS
export const MAX_ATTEMPTS_PER_CODE = 5
export const MAX_CODES_PER_EMAIL = 10
export const CODE_REQUEST_WINDOW_MS = DAY_MS

const KEY_PREFIX = 'api-users:email-verification'

export type AttemptSource = 'owner' | 'other'

export interface IssuedCode {
  userId: string
  issuedAt: number
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isCodeExpired({ issuedAt }: IssuedCode): boolean {
  return Date.now() - issuedAt >= CODE_LIFETIME_MS
}

export async function reserveCodeRequest(email: string): Promise<boolean> {
  const count = await increment(
    `${KEY_PREFIX}:requests:${normalizeEmail(email)}`,
    CODE_REQUEST_WINDOW_MS
  )
  return count <= MAX_CODES_PER_EMAIL
}

export async function reserveAttempt(
  code: IssuedCode,
  source: AttemptSource
): Promise<boolean> {
  const count = await increment(
    `${codeKey(code)}:attempts:${source}`,
    CODE_LIFETIME_MS
  )
  return count <= MAX_ATTEMPTS_PER_CODE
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

function codeKey({ userId, issuedAt }: IssuedCode): string {
  return `${KEY_PREFIX}:code:${userId}:${issuedAt}`
}

async function increment(key: string, ttlMs: number): Promise<number> {
  const client = await queue.client
  const results = await client
    .multi()
    .set(key, 0, 'PX', ttlMs, 'NX')
    .incr(key)
    .exec()
  const [error, count] = results?.[1] ?? []
  if (error != null) throw error
  if (typeof count !== 'number')
    throw new Error('Email verification count is unavailable')
  return count
}
