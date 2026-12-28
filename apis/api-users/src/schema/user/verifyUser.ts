import crypto from 'crypto'
import { setTimeout } from 'timers/promises'

import { queue } from '../../workers/email/queue'
import type { VerifyUserJob } from '../../workers/email/service/service'
import { logger } from '../logger'

import { type AppType } from './enums/app'
import {
  SENDING_TIMEOUT_MS,
  claimSending,
  releaseReservation,
  releaseSending,
  reserveCodeRequest
} from './verificationLimits'

const SENDING_POLL_MS = 50

export function generateSixDigitNumber(): string {
  return crypto.randomInt(100000, 999999).toString()
}

export async function verifyUser(
  userId: string,
  email: string,
  redirect?: string,
  app?: AppType | undefined
): Promise<boolean> {
  const requestedAt = Date.now()
  let claim = await claimSending(userId)
  const overlapped = claim == null
  while (claim == null) {
    if (Date.now() - requestedAt > SENDING_TIMEOUT_MS)
      throw new Error('Timed out waiting to send a verification code')
    await setTimeout(SENDING_POLL_MS)
    claim = await claimSending(userId)
  }

  try {
    if (
      overlapped &&
      (await wasSentSince(requestedAt, { userId, email, redirect, app }))
    )
      return true
    return await sendCountedCode(userId, email, redirect, app)
  } finally {
    await releaseSending(claim).catch((error) => {
      logger.error(error, 'failed to release the verification code claim')
    })
  }
}

async function wasSentSince(
  requestedAt: number,
  { userId, email, redirect, app }: Omit<VerifyUserJob, 'token'>
): Promise<boolean> {
  const job = await queue.getJob(userId)
  return (
    job != null &&
    job.timestamp >= requestedAt &&
    job.data.email === email &&
    job.data.redirect === redirect &&
    job.data.app === app
  )
}

async function sendCountedCode(
  userId: string,
  email: string,
  redirect?: string,
  app?: AppType | undefined
): Promise<boolean> {
  const request = await reserveCodeRequest(email)
  if (request == null) return false

  try {
    await sendCode(userId, email, redirect, app)
  } catch (error) {
    await releaseReservation(request)
    throw error
  }
  return true
}

async function sendCode(
  userId: string,
  email: string,
  redirect?: string,
  app?: AppType | undefined
): Promise<void> {
  const isExample = email.endsWith('@example.com')
  const token = isExample
    ? (process.env.EXAMPLE_EMAIL_TOKEN ?? generateSixDigitNumber()) // Use random token if EXAMPLE_EMAIL_TOKEN not set
    : generateSixDigitNumber()

  const job = await queue.getJob(userId)
  if (job != null) {
    await job.remove()
    await queue.add(
      'verifyUser',
      {
        userId,
        email,
        token,
        redirect,
        app
      },
      {
        jobId: userId,
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600 // keep up to 24 hours
        }
      }
    )
  } else {
    await queue.add(
      'verifyUser',
      {
        userId,
        email,
        token,
        redirect,
        app
      },
      {
        jobId: userId,
        removeOnComplete: {
          age: 24 * 3600 // keep up to 24 hours
        },
        removeOnFail: {
          age: 24 * 3600 // keep up to 24 hours
        }
      }
    )
  }
}
