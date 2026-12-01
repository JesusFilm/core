import { mockDeep } from 'vitest-mock-extended'

import type {
  Prisma,
  UserAIAgent
} from '@core/prisma/users/authorizationClient'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import type { AuthConfig } from './config'
import { createPermissionAuthority } from './permissions'
import {
  type Database,
  adapterFactory,
  assertRuntimeRole,
  lockApprovalProfile
} from './store'

const now = new Date('2026-12-01T00:00:00Z')
const config = { AUTH_ENVIRONMENT: 'local' } as AuthConfig
function fixture() {
  const db = mockDeep<Database>()
  // Prisma delegates are objects. mockDeep's callable delegates would be
  // mistaken for methods by the transaction-scoped adapter proxy.
  Object.assign(db, {
    oAuthArtifact: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn()
    },
    userAIAgent: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn()
    },
    authorizationGate: { upsert: vi.fn(), createMany: vi.fn() }
  })
  db.$queryRaw.mockResolvedValue([{ time: now, generation: 0, open: true }])
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: Prisma.TransactionClient) => Promise<unknown>)(db)
  )
  db.authorizationGate.upsert.mockImplementation(
    ({ where }) =>
      Promise.resolve({ id: where.id, generation: 0, open: true }) as never
  )
  const checkIdentity = vi.fn().mockResolvedValue(undefined)
  const connection: UserAIAgent = {
    ...dynamicPolicy,
    id: 'connection-a',
    profileId: 'profile-uuid',
    userId: 'original-firebase-uid',
    firebaseCreatedAt: '2026-01-01T00:00:00Z',
    firebaseAuthTime: 123,
    clientId: 'client-a',
    environment: 'local',
    grantId: 'grant-a',
    mode: 'view',
    journeyIds: [],
    version: 1,
    historyGeneration: 0,
    approvedAt: now,
    expiresAt: new Date(now.getTime() + 60000),
    revokedAt: null,
    credentialsPending: false
  }
  db.userAIAgent.findUnique.mockResolvedValue(connection)
  db.oAuthArtifact.findFirst.mockResolvedValue({
    payload: { grantId: 'grant-a', sub: connection.userId },
    consumedAt: null
  } as never)
  return {
    db,
    connection,
    checkIdentity,
    adapters: adapterFactory(db, config, checkIdentity)
  }
}

describe('Users authorization persistence', () => {
  it('binds credentials to original Firebase identity independently of a relinked profile', async () => {
    const { connection, checkIdentity, adapters } = fixture()
    expect(await adapters('AccessToken').find('token')).toMatchObject({
      sub: 'original-firebase-uid'
    })
    expect(checkIdentity).toHaveBeenCalledWith({
      userId: 'original-firebase-uid',
      createdAt: connection.firebaseCreatedAt,
      authTime: 123
    })
    // A profile relink, deleted account or reused UID must pass the identity
    // provider's original incarnation check, never a lookup by profile or email.
    checkIdentity.mockRejectedValue(
      new Error('Original account no longer exists')
    )
    await expect(adapters('AccessToken').find('token')).rejects.toThrow(
      'Original account no longer exists'
    )
  })

  it.each(['revoked', 'expired', 'environment', 'policy'])(
    'rejects %s approval before issuing credential payload',
    async (reason) => {
      const { connection, adapters, checkIdentity } = fixture()
      if (reason === 'revoked') connection.revokedAt = now
      if (reason === 'expired') connection.expiresAt = now
      if (reason === 'environment') connection.environment = 'stage'
      if (reason === 'policy') connection.policyVersion = 2
      expect(await adapters('RefreshToken').find('token')).toBeUndefined()
      expect(checkIdentity).not.toHaveBeenCalled()
    }
  )

  it('rejects expiry after identity lookup and row locking', async () => {
    const { connection, adapters, checkIdentity } = fixture()
    checkIdentity.mockImplementation(async () => {
      connection.expiresAt = now
    })
    expect(await adapters('RefreshToken').find('token')).toBeUndefined()
  })

  it('keeps independent approvals for the same client and another client isolated by grant', async () => {
    const { db, connection, adapters } = fixture()
    const approvals = [
      connection,
      {
        ...connection,
        id: 'connection-b',
        grantId: 'grant-b',
        historyGeneration: 9
      },
      {
        ...connection,
        id: 'connection-c',
        grantId: 'grant-c',
        clientId: 'client-b'
      }
    ]
    db.userAIAgent.findUnique.mockImplementation(
      ({ where }) =>
        Promise.resolve(
          approvals.find((row) => row.grantId === where.grantId) ?? null
        ) as never
    )
    db.oAuthArtifact.findFirst.mockImplementation(
      ({ where } = {}) =>
        Promise.resolve({
          payload: { grantId: where?.id },
          consumedAt: null
        }) as never
    )
    connection.revokedAt = now
    expect(await adapters('RefreshToken').find('grant-a')).toBeUndefined()
    expect(await adapters('RefreshToken').find('grant-b')).toMatchObject({
      grantId: 'grant-b'
    })
    expect(await adapters('RefreshToken').find('grant-c')).toMatchObject({
      grantId: 'grant-c'
    })
    expect(approvals.map((row) => [row.id, row.historyGeneration])).toEqual([
      ['connection-a', 0],
      ['connection-b', 9],
      ['connection-c', 0]
    ])
  })

  it('preserves conditional single-use code consumption and rejects replay', async () => {
    const { db, adapters } = fixture()
    db.oAuthArtifact.findUnique.mockResolvedValue(null)
    db.oAuthArtifact.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
    await adapters('AuthorizationCode').consume('code-a')
    await expect(
      adapters('AuthorizationCode').consume('code-a')
    ).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(db.oAuthArtifact.updateMany).toHaveBeenCalledWith({
      where: {
        model: 'AuthorizationCode',
        id: 'code-a',
        consumedAt: null,
        expiresAt: { gt: now }
      },
      data: { consumedAt: now }
    })
  })

  it('permits only one consumer when credential redemption overlaps', async () => {
    const { db, adapters } = fixture()
    db.oAuthArtifact.findUnique.mockResolvedValue(null)
    db.oAuthArtifact.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
    const result = await Promise.allSettled([
      adapters('AuthorizationCode').consume('shared-code'),
      adapters('AuthorizationCode').consume('shared-code')
    ])
    expect(result.map((entry) => entry.status).sort()).toEqual([
      'fulfilled',
      'rejected'
    ])
  })

  it('uses unique insertion for refresh replay markers', async () => {
    const { db, adapters } = fixture()
    db.oAuthArtifact.create.mockRejectedValueOnce(
      new Error('unique replay marker')
    )
    await expect(
      adapters('ReplayDetection').upsert('replay', {}, 60)
    ).rejects.toThrow('unique replay marker')
    expect(db.oAuthArtifact.upsert).not.toHaveBeenCalled()
  })

  it('requires a current profile reference when creating an approval', async () => {
    const { db } = fixture()
    db.$queryRaw
      .mockResolvedValueOnce([{ id: 'profile-uuid' }])
      .mockResolvedValueOnce([])
    expect(await lockApprovalProfile(db, 'firebase-uid')).toBe('profile-uuid')
    await expect(lockApprovalProfile(db, 'relinked-uid')).rejects.toThrow(
      'User profile unavailable'
    )
  })

  it('rejects elevated and incomplete runtime roles', async () => {
    const { db } = fixture()
    db.$queryRaw.mockResolvedValueOnce([{ unsafe: true }])
    await expect(assertRuntimeRole(db)).rejects.toThrow(
      'Restricted runtime database role required'
    )
    db.$queryRaw
      .mockResolvedValueOnce([{ unsafe: false }])
      .mockResolvedValueOnce([{ allowed: false }])
    await expect(assertRuntimeRole(db)).rejects.toThrow(
      'Auth storage permissions unavailable'
    )
  })
})

describe('Users profile retirement reference', () => {
  it.each([true, false])(
    'releases only settled original-identity references, pending=%s',
    async (pending) => {
      const { db } = fixture()
      db.userAIAgent.findMany.mockImplementation(({ where, select } = {}) => {
        if (where?.profile)
          return Promise.resolve([{ userId: 'original-uid' }]) as never
        return Promise.resolve(
          select?.id ? [{ id: 'connection-a' }] : []
        ) as never
      })
      db.retiredAccount.findUnique.mockResolvedValue({
        userId: 'retired',
        retiredAt: now
      })
      db.connectionChange.findMany.mockResolvedValue([])
      db.connectionChange.count.mockResolvedValue(pending ? 1 : 0)
      const secret = 'synthetic-users-secret-with-at-least-32-characters'
      const authority = createPermissionAuthority(
        { AUTH_PERMISSION_USERS_SECRET: secret } as AuthConfig,
        db
      )
      const result = await authority(
        '/internal/permissions/retire-account',
        'Bearer ' + secret,
        { userId: 'relinked-uid' }
      )
      expect(result.status).toBe(pending ? 'pending' : 'complete')
      if (pending) {
        expect(db.userAIAgent.updateMany).not.toHaveBeenCalled()
        return
      }
      expect(db.userAIAgent.updateMany).toHaveBeenCalledWith({
        where: { userId: 'original-uid', revokedAt: { not: null } },
        data: { profileId: null }
      })
      expect(db.userAIAgent.deleteMany).not.toHaveBeenCalled()
      expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
    }
  )
})
