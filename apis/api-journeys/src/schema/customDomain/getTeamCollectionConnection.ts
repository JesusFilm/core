import { prisma } from '@core/prisma/journeys/client'

import { forbidden } from '../campaign/errors'

export async function getTeamCollectionConnection(id: string, teamId: string) {
  const where = { id, teamId }
  const collection = await prisma.journeyCollection.findFirst({ where })
  if (collection == null)
    throw forbidden('journey collection not found for this custom domain team')

  return { connect: where }
}
