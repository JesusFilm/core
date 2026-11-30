import { JourneyTheme } from '@core/prisma/journeys/client'

import { Journey } from '../src/schema/journey/journey.acl'

import { journeyWithAcl } from './journeyWithAcl'

export const journeyThemeUser = {
  id: 'userId',
  email: 'test@example.com',
  emailVerified: true,
  firstName: 'Test',
  lastName: 'User',
  imageUrl: null
}

interface JourneyAccess {
  teamRole?: 'manager' | 'member'
  journeyRole?: 'owner' | 'editor' | 'inviteRequested'
}

/**
 * A team journey whose only access rows for `journeyThemeUser` are the ones
 * passed in. The team manager is always someone else, so a case only passes
 * on the access it names.
 */
export function journeyWithAccess({
  teamRole,
  journeyRole
}: JourneyAccess = {}): Journey {
  const now = new Date()
  const otherManager = {
    id: 'managerMembershipId',
    userId: 'managerId',
    teamId: 'teamId',
    role: 'manager' as const,
    createdAt: now,
    updatedAt: now
  }
  const base = journeyWithAcl()

  return journeyWithAcl({
    team: {
      ...base.team!,
      userTeams: [
        otherManager,
        ...(teamRole == null
          ? []
          : [
              {
                id: 'membershipId',
                userId: journeyThemeUser.id,
                teamId: 'teamId',
                role: teamRole,
                createdAt: now,
                updatedAt: now
              }
            ])
      ]
    },
    userJourneys:
      journeyRole == null
        ? []
        : [
            {
              id: 'userJourneyId',
              userId: journeyThemeUser.id,
              journeyId: 'journeyId',
              role: journeyRole,
              updatedAt: now,
              openedAt: null
            }
          ]
  })
}

export function journeyTheme(
  overrides: Partial<JourneyTheme> = {}
): JourneyTheme {
  const now = new Date()
  return {
    id: 'journeyThemeId',
    journeyId: 'journeyId',
    userId: 'managerId',
    headerFont: 'Montserrat',
    bodyFont: 'Open Sans',
    labelFont: 'Roboto',
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}
