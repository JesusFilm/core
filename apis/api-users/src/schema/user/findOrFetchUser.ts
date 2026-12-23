import { GraphQLError } from 'graphql'

import { Prisma, User, prisma } from '@core/prisma/users/client'
import {
  type UserRecord,
  auth,
  sanitizeDisplayName,
  sanitizePhotoURL,
  splitDisplayName
} from '@core/yoga/firebaseClient'

import { logger } from '../logger'

import { type AppType } from './enums/app'
import { isEmailHeldByAnotherUser } from './findUserByEmail'
import { isFirebaseNotFound } from './isFirebaseNotFound'
import { verifyUser } from './verifyUser'

const ERROR_PSQL_UNIQUE_CONSTRAINT_VIOLATED = 'P2002'
const ERROR_PSQL_RECORD_NOT_FOUND = 'P2025'

export class UserEmailConflictError extends GraphQLError {
  constructor() {
    super('This email is already linked to another account.', {
      extensions: { code: 'USER_EMAIL_CONFLICT' }
    })
    this.name = 'UserEmailConflictError'
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === ERROR_PSQL_UNIQUE_CONSTRAINT_VIOLATED
  )
}

function isRecordNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === ERROR_PSQL_RECORD_NOT_FOUND
  )
}

async function assertPreviousUidIsStale(previousUserId: string): Promise<void> {
  try {
    await auth.getUser(previousUserId)
  } catch (error) {
    if (isFirebaseNotFound(error)) return
    throw error
  }
  throw new UserEmailConflictError()
}

async function relinkUserToFirebaseUid(
  email: string,
  userId: string
): Promise<User> {
  const holder = await prisma.user.findUnique({ where: { email } })
  if (holder == null) {
    const relinkedByOtherCall = await prisma.user.findUnique({
      where: { userId }
    })
    if (relinkedByOtherCall != null) return relinkedByOtherCall
    throw new Error('User row holding the email disappeared during re-link')
  }
  if (holder.userId === userId) return holder
  if (holder.superAdmin) throw new UserEmailConflictError()

  const normalizedEmail = email.trim().toLowerCase()
  if (await isEmailHeldByAnotherUser(normalizedEmail, holder.userId))
    throw new UserEmailConflictError()

  await assertPreviousUidIsStale(holder.userId)

  try {
    const relinked = await prisma.user.update({
      where: {
        id: holder.id,
        userId: holder.userId,
        email,
        superAdmin: false
      },
      data: { userId, emailVerified: true, email: normalizedEmail }
    })
    logger.warn(
      { userRowId: holder.id, previousUserId: holder.userId, userId },
      'findOrFetchUser: re-linked User on verified email'
    )
    return relinked
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const rowForUserId = await prisma.user.findUnique({ where: { userId } })
      if (rowForUserId != null) return rowForUserId
      throw new UserEmailConflictError()
    }
    if (!isRecordNotFoundError(error)) throw error
    const relinkedByOtherCall = await prisma.user.findUnique({
      where: { userId }
    })
    if (relinkedByOtherCall == null) throw error
    return relinkedByOtherCall
  }
}

async function resolveCreateConflict(
  error: unknown,
  userId: string,
  email: string | null,
  emailVerified: boolean
): Promise<User> {
  const racedUser = await prisma.user.findUnique({ where: { userId } })
  if (racedUser != null) {
    const emailChanged = email != null && email !== racedUser.email
    if (emailVerified && (!racedUser.emailVerified || emailChanged)) {
      if (
        emailChanged &&
        (await isEmailHeldByAnotherUser(email, racedUser.userId))
      )
        throw new UserEmailConflictError()
      try {
        return await prisma.user.update({
          where: { userId },
          data: { emailVerified: true, ...(email != null && { email }) }
        })
      } catch (syncError) {
        if (!isUniqueConstraintError(syncError)) throw syncError
        throw new UserEmailConflictError()
      }
    }
    return racedUser
  }

  if (email == null) throw error
  const emailHolder = await prisma.user.findUnique({ where: { email } })
  if (emailHolder == null) throw error

  if (!emailVerified) throw new UserEmailConflictError()
  return await relinkUserToFirebaseUid(email, userId)
}

function resolveProviderProfile(firebaseUser: UserRecord): {
  displayName: string | null
  photoURL: string | null
} {
  const linked = firebaseUser.providerData?.find(
    (p) => p.providerId !== 'firebase'
  )
  return {
    displayName: sanitizeDisplayName(
      firebaseUser.displayName ?? linked?.displayName
    ),
    photoURL: sanitizePhotoURL(firebaseUser.photoURL ?? linked?.photoURL)
  }
}

export async function findOrFetchUser(
  query: { select?: Prisma.UserSelect; include?: undefined },
  userId: string,
  redirect: string | undefined = undefined,
  app?: AppType | undefined
): Promise<User | null> {
  const existingUser = await prisma.user.findUnique({
    ...query,
    where: {
      userId
    }
  })
  if (existingUser != null && existingUser.emailVerified == null) {
    const user = await prisma.user.update({
      where: {
        userId
      },
      data: {
        emailVerified: false
      }
    })
    return user
  }

  if (existingUser != null && existingUser.emailVerified != null) {
    if (existingUser.emailVerified === false) {
      const firebaseUser = await auth.getUser(userId)
      if (firebaseUser.emailVerified) {
        const syncedEmail = firebaseUser.email?.trim().toLowerCase()
        if (
          syncedEmail != null &&
          syncedEmail !== existingUser.email &&
          (await isEmailHeldByAnotherUser(syncedEmail, userId))
        )
          throw new UserEmailConflictError()
        const { displayName, photoURL } = resolveProviderProfile(firebaseUser)
        const split = splitDisplayName(displayName)
        try {
          return await prisma.user.update({
            where: { userId },
            data: {
              emailVerified: true,
              ...(split != null && {
                firstName: split.firstName,
                lastName: split.lastName
              }),
              ...(syncedEmail != null && { email: syncedEmail }),
              ...(photoURL != null && { imageUrl: photoURL })
            }
          })
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error
          throw new UserEmailConflictError()
        }
      }
    }
    return existingUser
  }

  const firebaseUser = await auth.getUser(userId)
  const { email, emailVerified } = firebaseUser
  const { displayName, photoURL: imageUrl } =
    resolveProviderProfile(firebaseUser)
  const split = splitDisplayName(displayName)

  const data = {
    userId,
    firstName: split?.firstName ?? 'Unknown User',
    lastName: split?.lastName ?? '',
    email: email != null ? email.trim().toLowerCase() : null,
    imageUrl,
    emailVerified
  }

  if (data.email != null) {
    const holderRows = await prisma.$queryRaw<
      Array<{ email: string; userId: string }>
    >`SELECT email, "userId" FROM "User" WHERE LOWER(email) = LOWER(${data.email}) ORDER BY "createdAt" ASC, id ASC LIMIT 1`
    const holder = holderRows?.[0]
    if (holder != null && holder.userId !== userId) {
      if (!emailVerified) throw new UserEmailConflictError()
      return await relinkUserToFirebaseUid(holder.email, userId)
    }
  }

  let user: User
  try {
    user = await prisma.user.create({ data })
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error
    return await resolveCreateConflict(error, userId, data.email, emailVerified)
  }
  if (email != null && !emailVerified)
    await verifyUser(userId, email, redirect, app)
  return user
}
