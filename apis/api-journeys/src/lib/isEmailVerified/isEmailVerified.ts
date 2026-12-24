import { prisma as usersDb } from '@core/prisma/users/client'
import { type User } from '@core/yoga/firebaseClient'

export async function isEmailVerified({
  id,
  email,
  emailVerified
}: Pick<User, 'id' | 'email' | 'emailVerified'>): Promise<boolean> {
  if (email == null) return false
  if (emailVerified) return true

  const user = await usersDb.user.findUnique({
    where: { userId: id },
    select: { email: true, emailVerified: true }
  })
  if (user?.email == null || !user.emailVerified) return false

  return normalizeEmail(user.email) === normalizeEmail(email)
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}
