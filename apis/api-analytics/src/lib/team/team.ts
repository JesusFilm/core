import { Prisma, users as User, prisma } from '@core/prisma/analytics/client'

/** Who is calling: the API key's user and the team the key is scoped to. */
export interface Caller {
  currentUser: User
  apiKeyTeamId?: bigint | null
}

/**
 * Sites the caller owns. Since Plausible v3 a site belongs to a team
 * (`sites.team_id`), and a user owns it by owning that team; `site_memberships`
 * is no longer read or written by Plausible. A team-scoped API key reaches only
 * its own team's sites, as Plausible's Stats API enforces.
 */
export function ownedSitesWhere({
  currentUser,
  apiKeyTeamId
}: Caller): Prisma.sitesWhereInput {
  return {
    ...(apiKeyTeamId != null ? { team_id: apiKeyTeamId } : {}),
    teams: {
      team_memberships: { some: { user_id: currentUser.id, role: 'owner' } }
    }
  }
}

/**
 * The team a new site is created in: the API key's own team, or, for a key
 * made before v3, the caller's first owned team, the one Plausible's own site
 * creation picks (`Teams.get_owned_team` orders by id). Either way the caller
 * must own it, so the site is one `ownedSitesWhere` finds. A site without a
 * team is invisible to Plausible: its Stats API answers 401 for it.
 */
export async function getSiteTeamId(caller: Caller): Promise<bigint> {
  const membership = await prisma.team_memberships.findFirst({
    select: { team_id: true },
    where: {
      user_id: caller.currentUser.id,
      role: 'owner',
      ...(caller.apiKeyTeamId != null ? { team_id: caller.apiKeyTeamId } : {})
    },
    orderBy: { team_id: 'asc' }
  })
  if (membership == null)
    throw new Error(
      'the API key user owns no Plausible team: create a site in the Plausible dashboard once, which creates one'
    )

  return membership.team_id
}
