import { vi } from 'vitest'

import { queue } from '../../workers/email/queue'

import { verifyUser } from './verifyUser'

const removeJob = vi.fn()
const reserveCodeRequest = vi.hoisted(() => vi.fn())

vi.mock('./verificationLimits', () => ({
  SENDING_TIMEOUT_MS: 10000,
  claimSending: vi.fn().mockResolvedValue({ userId: 'userId', id: 'id' }),
  releaseReservation: vi.fn(),
  releaseSending: vi.fn().mockResolvedValue(undefined),
  reserveCodeRequest
}))

vi.mock('../../workers/email/queue', () => ({
  __esModule: true,
  queue: {
    add: vi.fn(),
    getJob: vi
      .fn()
      .mockImplementation((jobId: string) =>
        jobId === 'userId'
          ? { data: { token: 'token' }, remove: removeJob }
          : null
      )
  }
}))

describe('verifyUser', () => {
  const originalExampleEmailToken = process.env.EXAMPLE_EMAIL_TOKEN

  beforeEach(() => {
    reserveCodeRequest.mockResolvedValue({ key: 'key', id: 'id' })
  })

  afterEach(() => {
    vi.clearAllMocks()
    process.env.EXAMPLE_EMAIL_TOKEN = originalExampleEmailToken
  })

  it('should send an email with the correct subject and body', async () => {
    const email = 'tav@example.com'
    const userId = 'userId'
    await verifyUser(userId, email)
    expect(queue.add).toHaveBeenCalledWith(
      'verifyUser',
      {
        email,
        token: expect.any(String),
        userId,
        redirect: undefined,
        app: undefined
      },
      {
        jobId: expect.any(String),
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600
        }
      }
    )
  })

  it('should create new job if none exists', async () => {
    const email = 'tav@example.com'
    const userId = 'userId2'
    await verifyUser(userId, email)
    expect(removeJob).not.toHaveBeenCalled()
    expect(queue.add).toHaveBeenCalledWith(
      'verifyUser',
      {
        email,
        token: expect.any(String),
        userId,
        redirect: undefined,
        app: undefined
      },
      {
        jobId: expect.any(String),
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600
        }
      }
    )
  })

  it('should use example token', async () => {
    process.env.EXAMPLE_EMAIL_TOKEN = '123456'
    const email = 'tav@example.com'
    const userId = 'userId2'
    await verifyUser(userId, email)
    expect(removeJob).not.toHaveBeenCalled()
    expect(queue.add).toHaveBeenCalledWith(
      'verifyUser',
      {
        email,
        token: '123456',
        userId,
        redirect: undefined,
        app: undefined
      },
      {
        jobId: expect.any(String),
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600
        }
      }
    )
  })

  it('should use app if provided', async () => {
    const email = 'tav@example.com'
    const userId = 'userId2'
    await verifyUser(userId, email, undefined, 'JesusFilmOne')
    expect(queue.add).toHaveBeenCalledWith(
      'verifyUser',
      {
        email,
        token: expect.any(String),
        userId,
        redirect: undefined,
        app: 'JesusFilmOne'
      },
      {
        jobId: expect.any(String),
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600
        }
      }
    )
  })

  it('should return true when a code is sent', async () => {
    expect(await verifyUser('userId2', 'tav@email.com')).toBe(true)
    expect(reserveCodeRequest).toHaveBeenCalledWith('tav@email.com')
  })

  it('should keep the current code when no more codes can be requested', async () => {
    reserveCodeRequest.mockResolvedValue(null)
    expect(await verifyUser('userId', 'tav@email.com')).toBe(false)
    expect(removeJob).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })
})
