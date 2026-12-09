import type { Prisma } from '@core/prisma/journeys/client'

/** Current journey eligibility shared by MCP allocation, generation and attachment. */
export function mediaJourneyWhere(
  userId: string,
  journeyId: string
): Prisma.JourneyWhereInput {
  return {
    id: journeyId,
    aiEditingEnabled: true,
    deletedAt: null,
    archivedAt: null,
    trashedAt: null,
    status: { in: ['draft', 'published'] },
    AND: [
      { OR: [{ template: false }, { template: null }] },
      { OR: [{ templateSite: false }, { templateSite: null }] },
      {
        OR: [
          {
            userJourneys: {
              some: {
                userId: userId,
                role: { in: ['owner', 'editor'] }
              }
            }
          },
          {
            team: {
              userTeams: {
                some: {
                  userId: userId,
                  role: { in: ['manager', 'member'] }
                }
              }
            }
          }
        ]
      }
    ]
  }
}
