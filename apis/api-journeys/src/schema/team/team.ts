import { UserTeamRole, prisma } from '@core/prisma/journeys/client'

import { isInTeam } from '../authScopes'
import { builder } from '../builder'
import { TEAM_DOMAINS_WHERE } from '../customDomain/teamDomainsWhere'
import { IntegrationRef } from '../integration/integration'
import { QrCodeRef } from '../qrCode/qrCode'
import { UserTeamRef } from '../userTeam/userTeam'

export const TeamRef = builder.prismaObject('Team', {
  shareable: true,
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    title: t.exposeString('title', { nullable: false }),
    publicTitle: t.exposeString('publicTitle', { nullable: true }),
    createdAt: t.expose('createdAt', { type: 'DateTime', nullable: false }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime', nullable: false }),
    userTeams: t.field({
      type: [UserTeamRef],
      nullable: false,
      resolve: async (team, _args, context) => {
        if (context.type !== 'authenticated') return []

        const userId = context.user.id
        const userTeams = await prisma.userTeam.findMany({
          where: { teamId: team.id },
          include: { team: { include: { userTeams: true } } }
        })

        const isMember = userTeams.some(
          (ut) =>
            ut.userId === userId &&
            (ut.role === UserTeamRole.manager ||
              ut.role === UserTeamRole.member)
        )
        if (!isMember) return []

        return userTeams
      }
    }),
    customDomains: t.relation('customDomains', {
      nullable: false,
      description:
        "The team's own domains; a Campaign Domain belongs to its campaign and is left out.",
      query: { where: TEAM_DOMAINS_WHERE }
    }),
    integrations: t.prismaField({
      type: [IntegrationRef],
      nullable: false,
      resolve: async (query, team, _args, context) => {
        if (context.type !== 'authenticated') return []
        if (!(await isInTeam({ context, teamId: team.id }))) return []

        return await prisma.integration.findMany({
          ...query,
          where: { teamId: team.id }
        })
      }
    }),
    qrCodes: t.prismaField({
      type: [QrCodeRef],
      nullable: false,
      resolve: async (query, team, _args, context) => {
        if (context.type !== 'authenticated') return []
        if (!(await isInTeam({ context, teamId: team.id }))) return []

        return await prisma.qrCode.findMany({
          ...query,
          where: { teamId: team.id }
        })
      }
    })
  })
})
