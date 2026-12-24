import { Prisma } from '@core/prisma/journeys/client'

import { env } from '../../env'

const domainsByName = { orderBy: { name: 'asc' } } as const

export const INCLUDE_JOURNEY_PUBLIC_URL = {
  team: { include: { customDomains: domainsByName } },
  journeyCollectionJourneys: {
    include: {
      journeyCollection: { include: { customDomains: domainsByName } }
    }
  }
} satisfies Prisma.JourneyInclude

export type JourneyWithPublicUrl = Prisma.JourneyGetPayload<{
  include: typeof INCLUDE_JOURNEY_PUBLIC_URL
}>

/**
 * Where a journey is served, decided by the journey's own team (GLOSSARY.md:
 * Custom Domain): a route-all custom domain, else a domain of a collection
 * containing it, else the root domain. The collection and its domain must
 * both belong to the journey's team. Within a team or collection, use the
 * first eligible domain by name.
 */
export function getJourneyPublicUrl(journey: JourneyWithPublicUrl): string {
  const routeAllDomain = journey.team.customDomains.find(
    (domain) => domain.routeAllTeamJourneys
  )
  if (routeAllDomain != null)
    return `https://${routeAllDomain.name}/${journey.slug}`

  for (const { journeyCollection } of journey.journeyCollectionJourneys) {
    if (journeyCollection.teamId !== journey.teamId) continue
    const collectionDomain = journeyCollection.customDomains.find(
      (domain) => domain.teamId === journey.teamId
    )
    if (collectionDomain != null)
      return `https://${collectionDomain.name}/${journey.slug}`
  }

  return `${env.JOURNEYS_URL}/${journey.slug}`
}

/** The root-domain embed route, which skips the domain filter for any team. */
export function getJourneyEmbedUrl(
  journey: Pick<JourneyWithPublicUrl, 'slug'>
): string {
  return `${env.JOURNEYS_URL}/embed/${journey.slug}`
}
