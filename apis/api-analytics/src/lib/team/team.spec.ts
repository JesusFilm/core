import { users as User, team_memberships } from '@core/prisma/analytics/client'

import { prismaMock } from '../../../test/prismaMock'

import { getSiteTeamId, ownedSitesWhere } from '.'

describe('team', () => {
  const currentUser = { id: BigInt(1) } as unknown as User

  describe('ownedSitesWhere', () => {
    it('limits a key made before teams to sites in teams the caller owns', () => {
      expect(ownedSitesWhere({ currentUser, apiKeyTeamId: null })).toEqual({
        teams: {
          team_memberships: { some: { user_id: BigInt(1), role: 'owner' } }
        }
      })
    })

    it('limits a team-scoped key to its own team as well', () => {
      expect(ownedSitesWhere({ currentUser, apiKeyTeamId: BigInt(7) })).toEqual(
        {
          team_id: BigInt(7),
          teams: {
            team_memberships: { some: { user_id: BigInt(1), role: 'owner' } }
          }
        }
      )
    })
  })

  describe('getSiteTeamId', () => {
    it("picks the caller's first owned team for a key made before teams", async () => {
      prismaMock.team_memberships.findFirst.mockResolvedValue({
        team_id: BigInt(3)
      } as unknown as team_memberships)

      expect(await getSiteTeamId({ currentUser, apiKeyTeamId: null })).toBe(
        BigInt(3)
      )
      expect(prismaMock.team_memberships.findFirst).toHaveBeenCalledWith({
        select: { team_id: true },
        where: { user_id: BigInt(1), role: 'owner' },
        orderBy: { team_id: 'asc' }
      })
    })

    it("picks a team-scoped key's own team when the caller owns it", async () => {
      prismaMock.team_memberships.findFirst.mockResolvedValue({
        team_id: BigInt(7)
      } as unknown as team_memberships)

      expect(
        await getSiteTeamId({ currentUser, apiKeyTeamId: BigInt(7) })
      ).toBe(BigInt(7))
      expect(prismaMock.team_memberships.findFirst).toHaveBeenCalledWith({
        select: { team_id: true },
        where: { user_id: BigInt(1), role: 'owner', team_id: BigInt(7) },
        orderBy: { team_id: 'asc' }
      })
    })

    it('throws when the caller owns no team', async () => {
      prismaMock.team_memberships.findFirst.mockResolvedValue(null)

      await expect(
        getSiteTeamId({ currentUser, apiKeyTeamId: null })
      ).rejects.toThrow('the API key user owns no Plausible team')
    })
  })
})
