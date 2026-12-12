import { createHash } from 'node:crypto'

import { api_keys as PrismaApiKey } from '@core/prisma/analytics/client'

import { prismaMock } from '../../../test/prismaMock'

import { getApiKeyOwner } from '.'

describe('getApiKeyOwner', () => {
  const apiKey =
    'd53cae10f378d14b6ececb9a9d787c3d5d126b5ee95b52ecf4772f9bf43e43d4'

  const prismaUser = {
    id: 1,
    email: 'admin@example.com'
  }

  const keyHash = createHash('sha256')
    .update(`${process.env.PLAUSIBLE_SECRET_KEY_BASE}${apiKey}`)
    .digest('hex')
    .toLowerCase()

  describe('when apiKey is undefined', () => {
    it('returns undefined', async () => {
      expect(await getApiKeyOwner(undefined)).toBeUndefined()
    })
  })

  describe('when apiKey is not in database', () => {
    it('returns undefined', async () => {
      prismaMock.api_keys.findFirst.mockResolvedValue(null)
      expect(await getApiKeyOwner(apiKey)).toBeUndefined()
      expect(prismaMock.api_keys.findFirst).toHaveBeenCalledWith({
        include: { users: true },
        where: { key_prefix: 'd53cae' }
      })
    })
  })

  describe('when the hash does not match', () => {
    it('returns undefined', async () => {
      prismaMock.api_keys.findFirst.mockResolvedValue({
        key_hash: 'another-hash',
        team_id: null,
        users: prismaUser
      } as unknown as PrismaApiKey)

      expect(await getApiKeyOwner(apiKey)).toBeUndefined()
    })
  })

  describe('when apiKey is in database', () => {
    it('returns the user of a key made before teams, with no team', async () => {
      prismaMock.api_keys.findFirst.mockResolvedValue({
        key_hash: keyHash,
        team_id: null,
        users: prismaUser
      } as unknown as PrismaApiKey)

      expect(await getApiKeyOwner(apiKey)).toEqual({
        user: prismaUser,
        teamId: null
      })
      expect(prismaMock.api_keys.findFirst).toHaveBeenCalledWith({
        include: { users: true },
        where: { key_prefix: 'd53cae' }
      })
    })

    it('returns the user and team of a team-scoped key', async () => {
      prismaMock.api_keys.findFirst.mockResolvedValue({
        key_hash: keyHash,
        team_id: BigInt(7),
        users: prismaUser
      } as unknown as PrismaApiKey)

      expect(await getApiKeyOwner(apiKey)).toEqual({
        user: prismaUser,
        teamId: BigInt(7)
      })
    })
  })
})
