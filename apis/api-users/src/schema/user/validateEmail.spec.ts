import { getAuth } from 'firebase-admin/auth'
import { type Mock, vi } from 'vitest'

import type { FakeEmailQueue } from '../../../test/fakeEmailQueue'
import { prismaMock } from '../../../test/prismaMock'
import { queue } from '../../workers/email/queue'

import { validateEmail } from './validateEmail'
import { verifyUser } from './verifyUser'

const HOUR_MS = 60 * 60 * 1000

const firebaseAuth = vi.hoisted(() => ({
  getUser: vi.fn(),
  updateUser: vi.fn()
}))

vi.mock('../../workers/email/queue', async () => {
  const { FakeEmailQueue } = await import(
    /* webpackChunkName: "fake-email-queue" */ '../../../test/fakeEmailQueue'
  )
  return { __esModule: true, queue: new FakeEmailQueue() }
})

vi.mock('firebase-admin/auth', () => ({
  __esModule: true,
  getAuth: vi.fn().mockReturnValue(firebaseAuth)
}))

const userId = 'userId'
const userEmail = 'user@email.com'
const emailQueue = queue as unknown as FakeEmailQueue

async function sendCode(): Promise<string> {
  await verifyUser(userId, userEmail)
  return await currentCode()
}

async function currentCode(): Promise<string> {
  const job = await emailQueue.getJob(userId)
  if (job == null) throw new Error('No code was sent')
  return job.data.token
}

async function sendOverlapping(count: number): Promise<boolean[]> {
  return await Promise.all(
    Array.from({ length: count }, () => verifyUser(userId, userEmail))
  )
}

function wrongCode(code: string): string {
  return code === '100000' ? '100001' : '100000'
}

async function failAttempts(
  count: number,
  code: string,
  callerId?: string
): Promise<void> {
  for (let attempt = 0; attempt < count; attempt++)
    expect(
      await validateEmail(userId, userEmail, wrongCode(code), callerId)
    ).toBe(false)
}

describe('validateEmail', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    emailQueue.clear()
    firebaseAuth.getUser.mockResolvedValue({ email: userEmail })
    firebaseAuth.updateUser.mockResolvedValue({})
    ;(prismaMock.$transaction as unknown as Mock).mockImplementation(
      async (run: (tx: typeof prismaMock) => Promise<unknown>) =>
        await run(prismaMock)
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    process.env = { ...originalEnv }
  })

  it('should confirm the email with the right code', async () => {
    const code = await sendCode()

    expect(await validateEmail(userId, 'User@Email.com', code)).toBe(true)
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { userId },
      data: { emailVerified: true }
    })
    expect(firebaseAuth.updateUser).toHaveBeenCalledWith(userId, {
      emailVerified: true
    })
  })

  it('should refuse when no code was sent', async () => {
    expect(await validateEmail('userId2', userEmail, '123456')).toBe(false)
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('should confirm the email after a few wrong codes', async () => {
    const code = await sendCode()
    await failAttempts(4, code)

    expect(await validateEmail(userId, userEmail, code)).toBe(true)
  })

  it('should refuse the right code once attempts run out', async () => {
    const code = await sendCode()
    await failAttempts(5, code)

    expect(await validateEmail(userId, userEmail, code)).toBe(false)
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('should count parallel attempts', async () => {
    const code = await sendCode()

    const results = await Promise.all([
      ...Array.from(
        { length: 50 },
        async () => await validateEmail(userId, userEmail, wrongCode(code))
      ),
      validateEmail(userId, userEmail, code)
    ])

    expect(results.every((result) => !result)).toBe(true)
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('should keep attempts for the account owner when others run out', async () => {
    const code = await sendCode()
    await failAttempts(5, code)
    await failAttempts(5, code, 'anotherUserId')

    expect(await validateEmail(userId, userEmail, code, 'anotherUserId')).toBe(
      false
    )
    expect(await validateEmail(userId, userEmail, code, userId)).toBe(true)
  })

  it('should limit attempts by the account owner', async () => {
    const code = await sendCode()
    await failAttempts(5, code, userId)

    expect(await validateEmail(userId, userEmail, code, userId)).toBe(false)
  })

  it('should accept a code until it is 24 hours old', async () => {
    const code = await sendCode()
    vi.advanceTimersByTime(24 * HOUR_MS - 1)

    expect(await validateEmail(userId, userEmail, code)).toBe(true)
  })

  it('should refuse a code that is 24 hours old', async () => {
    const code = await sendCode()
    vi.advanceTimersByTime(24 * HOUR_MS)

    expect(await validateEmail(userId, userEmail, code)).toBe(false)
  })

  it('should accept a code once', async () => {
    const code = await sendCode()

    expect(await validateEmail(userId, userEmail, code)).toBe(true)
    expect(await validateEmail(userId, userEmail, code)).toBe(false)
  })

  it('should accept a code once when used in parallel', async () => {
    const code = await sendCode()

    const results = await Promise.all(
      Array.from(
        { length: 5 },
        async () => await validateEmail(userId, userEmail, code)
      )
    )

    expect(results.filter((result) => result)).toHaveLength(1)
  })

  it('should let the code be used again when saving the result fails', async () => {
    const code = await sendCode()
    firebaseAuth.updateUser.mockRejectedValueOnce(new Error('unavailable'))

    await expect(validateEmail(userId, userEmail, code)).rejects.toThrow(
      'unavailable'
    )
    expect(await validateEmail(userId, userEmail, code)).toBe(true)
  })

  it.each([
    ['saving the result', firebaseAuth.updateUser],
    ['loading the account', firebaseAuth.getUser]
  ])(
    'should give back the last attempt when %s fails',
    async (_name, request) => {
      const code = await sendCode()
      await failAttempts(4, code)
      request.mockRejectedValueOnce(new Error('unavailable'))

      await expect(validateEmail(userId, userEmail, code)).rejects.toThrow(
        'unavailable'
      )
      expect(await validateEmail(userId, userEmail, code)).toBe(true)
    }
  )

  it('should give back only the attempt that failed to save', async () => {
    const code = await sendCode()
    await failAttempts(4, code)
    firebaseAuth.updateUser.mockRejectedValueOnce(new Error('unavailable'))

    await expect(validateEmail(userId, userEmail, code)).rejects.toThrow(
      'unavailable'
    )
    await failAttempts(1, code)
    expect(await validateEmail(userId, userEmail, code)).toBe(false)
  })

  it('should give back the last attempt after others were refused', async () => {
    const code = await sendCode()
    await failAttempts(4, code)
    firebaseAuth.updateUser.mockImplementationOnce(async () => {
      await failAttempts(3, code)
      throw new Error('unavailable')
    })

    await expect(validateEmail(userId, userEmail, code)).rejects.toThrow(
      'unavailable'
    )
    expect(await validateEmail(userId, userEmail, code)).toBe(true)
  })

  it('should recover with a new code after attempts run out', async () => {
    const firstCode = await sendCode()
    await failAttempts(5, firstCode)
    vi.advanceTimersByTime(1000)
    const secondCode = await sendCode()

    expect(await validateEmail(userId, userEmail, secondCode)).toBe(true)
  })

  it('should limit how many codes an email address can be sent', async () => {
    for (let request = 0; request < 10; request++) {
      expect(await verifyUser(userId, userEmail)).toBe(true)
      vi.advanceTimersByTime(1000)
    }
    const lastCode = await currentCode()

    expect(await verifyUser(userId, 'User@Email.com')).toBe(false)
    expect(await verifyUser('recreatedUserId', userEmail)).toBe(false)
    expect(await verifyUser('userId2', 'other@email.com')).toBe(true)
    expect(await currentCode()).toBe(lastCode)
    expect(await validateEmail(userId, userEmail, lastCode)).toBe(true)
  })

  it('should send codes again after 24 hours', async () => {
    for (let request = 0; request < 11; request++)
      await verifyUser(userId, userEmail)
    vi.advanceTimersByTime(24 * HOUR_MS)
    const code = await sendCode()

    expect(await validateEmail(userId, userEmail, code)).toBe(true)
  })

  it('should not count a code that could not be sent', async () => {
    for (let request = 0; request < 9; request++)
      await verifyUser(userId, userEmail)
    vi.spyOn(emailQueue, 'add').mockRejectedValueOnce(new Error('unavailable'))

    await expect(verifyUser(userId, userEmail)).rejects.toThrow('unavailable')
    expect(await verifyUser(userId, userEmail)).toBe(true)
    expect(await verifyUser(userId, userEmail)).toBe(false)
  })

  it('should count overlapping requests that send one code once', async () => {
    const add = vi.spyOn(emailQueue, 'add')
    expect(await sendOverlapping(3)).toEqual([true, true, true])
    expect(add).toHaveBeenCalledTimes(1)

    for (let sent = 1; sent < 10; sent++)
      expect(await verifyUser(userId, userEmail)).toBe(true)
    expect(await verifyUser(userId, userEmail)).toBe(false)
    expect(add).toHaveBeenCalledTimes(10)
  })

  it('should share the last code allowed with overlapping requests', async () => {
    for (let sent = 0; sent < 9; sent++) await verifyUser(userId, userEmail)

    expect(await sendOverlapping(3)).toEqual([true, true, true])
    expect(await verifyUser(userId, userEmail)).toBe(false)
  })

  it('should send a code when the request it overlaps fails', async () => {
    const add = vi.spyOn(emailQueue, 'add')
    add.mockRejectedValueOnce(new Error('queue down'))
    const results = await Promise.allSettled([
      verifyUser(userId, userEmail),
      verifyUser(userId, userEmail)
    ])

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected'
    ])
    expect(add).toHaveBeenCalledTimes(2)
    expect(await validateEmail(userId, userEmail, await currentCode())).toBe(
      true
    )
  })

  it('should not share a code sent with other details', async () => {
    const add = vi.spyOn(emailQueue, 'add')
    expect(
      await Promise.all([
        verifyUser(userId, userEmail, '/first'),
        verifyUser(userId, userEmail, '/second')
      ])
    ).toEqual([true, true])
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('should count a sent code when clearing up afterwards fails', async () => {
    const client = await emailQueue.client
    for (let sent = 0; sent < 9; sent++) await verifyUser(userId, userEmail)
    vi.spyOn(client, 'eval').mockRejectedValueOnce(new Error('redis down'))

    expect(await verifyUser(userId, userEmail)).toBe(true)
    vi.setSystemTime(Date.now() + 11 * 1000)
    expect(await verifyUser(userId, userEmail)).toBe(false)
  })

  it('should send a code straight after one that could not be sent', async () => {
    vi.spyOn(emailQueue, 'add').mockRejectedValueOnce(new Error('queue down'))
    await expect(verifyUser(userId, userEmail)).rejects.toThrow('queue down')

    expect(await validateEmail(userId, userEmail, await sendCode())).toBe(true)
  })

  it('should count codes over the preceding 24 hours', async () => {
    await verifyUser(userId, userEmail)
    vi.advanceTimersByTime(23 * HOUR_MS)
    for (let request = 0; request < 9; request++)
      expect(await verifyUser(userId, userEmail)).toBe(true)
    expect(await verifyUser(userId, userEmail)).toBe(false)

    vi.advanceTimersByTime(HOUR_MS)
    expect(await verifyUser(userId, userEmail)).toBe(true)
    expect(await verifyUser(userId, userEmail)).toBe(false)

    vi.advanceTimersByTime(23 * HOUR_MS)
    expect(await verifyUser(userId, userEmail)).toBe(true)
  })

  it('should refuse a code that was sent to another address', async () => {
    await verifyUser(userId, 'other@email.com')

    expect(await validateEmail(userId, userEmail, await currentCode())).toBe(
      false
    )
  })

  it('should refuse a code when the account has changed address', async () => {
    const code = await sendCode()
    firebaseAuth.getUser.mockResolvedValue({ email: 'other@email.com' })

    expect(await validateEmail(userId, userEmail, code)).toBe(false)
    expect(firebaseAuth.updateUser).not.toHaveBeenCalled()
  })

  it('should validate email for example.com emails', async () => {
    process.env.EXAMPLE_EMAIL_TOKEN = 'example-token'
    const exampleEmail = 'playwrightuser@example.com'

    for (let attempt = 0; attempt < 6; attempt++)
      expect(
        await validateEmail('bypassUser', exampleEmail, 'example-token')
      ).toBe(true)

    expect(getAuth).toHaveBeenCalled()
    expect(firebaseAuth.updateUser).toHaveBeenCalledWith('bypassUser', {
      emailVerified: true
    })
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { userId: 'bypassUser' },
      data: { emailVerified: true }
    })
  })
})
