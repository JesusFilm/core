import { getAuth } from 'firebase-admin/auth'

import { prisma } from '@core/prisma/users/client'
import { firebaseClient } from '@core/yoga/firebaseClient'

import { queue } from '../../workers/email/queue'

import {
  type IssuedCode,
  claimCode,
  isCodeExpired,
  normalizeEmail,
  releaseCode,
  releaseReservation,
  reserveAttempt
} from './verificationLimits'

export async function validateEmail(
  userId: string,
  userEmail: string,
  token: string,
  callerId?: string
): Promise<boolean> {
  if (
    userEmail.endsWith('@example.com') &&
    token === process.env.EXAMPLE_EMAIL_TOKEN
  ) {
    await updateEmailVerified(userId)
    return true
  }

  const job = await queue.getJob(userId)
  if (job == null) return false

  const code = { userId, issuedAt: job.timestamp }
  if (isCodeExpired(code)) return false

  const codeEmail = normalizeEmail(job.data.email)
  if (codeEmail !== normalizeEmail(userEmail)) return false

  const attempt = await reserveAttempt(
    code,
    callerId === userId ? 'owner' : 'other'
  )
  if (attempt == null) return false
  if (job.data.token !== token) return false

  try {
    return await confirmEmail(code, codeEmail)
  } catch (error) {
    await releaseReservation(attempt)
    throw error
  }
}

async function confirmEmail(code: IssuedCode, email: string): Promise<boolean> {
  if (!(await isCurrentFirebaseEmail(code.userId, email))) return false
  if (!(await claimCode(code))) return false

  try {
    await updateEmailVerified(code.userId)
  } catch (error) {
    await releaseCode(code)
    throw error
  }
  return true
}

async function isCurrentFirebaseEmail(
  userId: string,
  email: string
): Promise<boolean> {
  const firebaseUser = await getAuth(firebaseClient).getUser(userId)
  return (
    firebaseUser.email != null && normalizeEmail(firebaseUser.email) === email
  )
}

async function updateEmailVerified(userId: string): Promise<void> {
  const auth = getAuth(firebaseClient)
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { userId },
      data: { emailVerified: true }
    })

    await auth.updateUser(userId, {
      emailVerified: true
    })
  })
}
