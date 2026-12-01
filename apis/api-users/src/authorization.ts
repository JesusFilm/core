import { createUsersAuthorizationDatabase } from '@core/prisma/users/authorizationClient'

import { createAuthorization } from '../../api-auth/src/authorization'
import {
  firebaseIdentity,
  gatewayEligibility
} from '../../api-auth/src/identity'

import type { readUsersAuthorizationConfig } from './authorizationConfig'
import { logger } from './logger'

export function createUsersAuthorization(
  settings: NonNullable<ReturnType<typeof readUsersAuthorizationConfig>>
) {
  const db = createUsersAuthorizationDatabase(
    settings.config.PG_DATABASE_URL_USERS_AUTH
  )
  try {
    const authorization = createAuthorization(settings.config, {
      db,
      identity: firebaseIdentity(settings.config),
      eligibility: gatewayEligibility(settings.config),
      internalHost: settings.privateHost,
      logger
    })
    return { authorization, disconnect: () => db.$disconnect() }
  } catch (error) {
    void db.$disconnect().catch(() => undefined)
    throw error
  }
}
