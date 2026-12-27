import {
  Prisma,
  UserJourneyRole,
  UserTeamRole
} from '@core/prisma/journeys/client'

import { INTERACTION_EVENT_FILTER } from '../capture/captureTypes'

export function journeyEventReadFilters(
  readerUserId: string
): Prisma.EventWhereInput[] {
  return [
    {
      journey: {
        deletedAt: null,
        OR: [
          {
            team: {
              userTeams: {
                some: {
                  userId: readerUserId,
                  role: { in: [UserTeamRole.manager, UserTeamRole.member] }
                }
              }
            }
          },
          {
            userJourneys: {
              some: { userId: readerUserId, role: UserJourneyRole.owner }
            }
          }
        ]
      }
    },
    INTERACTION_EVENT_FILTER
  ]
}
