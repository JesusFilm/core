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
  db.$transaction.mockImplementation(async (callback) => callback(db))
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
    displayName: null,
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
  } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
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
  function retirementFixture() {
    const db = mockDeep<Database>()
    const original = fixture().connection
    const historical: UserAIAgent = {
      ...original,
      profileId: 'profile-x',
      userId: 'uid-a'
    }
    const fresh: UserAIAgent = {
      ...original,
      id: 'fresh-approval',
      grantId: 'fresh-grant',
      profileId: 'profile-y',
      userId: 'uid-a',
      firebaseCreatedAt: '2026-12-01T00:00:00Z'
    }
    const target: UserAIAgent = {
      ...original,
      id: 'target-approval',
      grantId: 'target-grant',
      profileId: 'profile-x',
      userId: 'uid-b'
    }
    const rows = [historical, fresh, target]
    const retiredAccounts = new Map<
      string,
      { userId: string; retiredAt: Date }
    >()
    const accepted = new Set([historical.id])
    const changes: Prisma.ConnectionChangeGetPayload<Record<string, never>>[] =
      []
    const gates = new Map(
      [
        'account:uid-a',
        'account:uid-b',
        ...rows.map((row) => 'connection:' + row.id)
      ].map((id) => [id, { id, open: true, generation: 0 }])
    )
    const matches = (
      row: UserAIAgent,
      where: Prisma.UserAIAgentWhereInput = {}
    ) =>
      (!where.profile || row.profileId === 'profile-x') &&
      (!where.id || row.id === where.id) &&
      (!where.userId || row.userId === where.userId) &&
      (!where.profileId || row.profileId === where.profileId) &&
      (!where.firebaseCreatedAt ||
        row.firebaseCreatedAt === where.firebaseCreatedAt) &&
      (where.revokedAt === undefined ||
        (where.revokedAt === null
          ? row.revokedAt === null
          : row.revokedAt !== null))
    const prismaResult = <T>(value: T): Prisma.PrismaPromise<T> =>
      Object.defineProperty(Promise.resolve(value), Symbol.toStringTag, {
        value: 'PrismaPromise'
      }) as Prisma.PrismaPromise<T>
    db.$transaction.mockImplementation(async (callback) => callback(db))
    db.$queryRaw.mockResolvedValue([{ time: now }])
    db.retiredAccount.findUnique.mockImplementation(
      ({ where }) => prismaResult(retiredAccounts.get(where.userId!) ?? null) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    )
    db.retiredAccount.create.mockImplementation(({ data }) => {
      const account = { userId: data.userId, retiredAt: now }
      retiredAccounts.set(account.userId, account)
      return prismaResult(account)
    })
    db.userAIAgent.findMany.mockImplementation(({ where } = {}) =>
      prismaResult(rows.filter((row) => matches(row, where)))
    )
    db.userAIAgent.findUniqueOrThrow.mockImplementation(
      ({ where }) =>
        prismaResult(rows.find((row) => row.id === where.id)!) as never // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    )
    db.userAIAgent.findUnique.mockImplementation(
      ({ where }) =>
        prismaResult(rows.find((row) => matches(row, where)) ?? null) as never
    )
    db.userAIAgent.update.mockImplementation(({ where, data }) => {
      const row = rows.find((row) => row.id === where.id)!
      row.revokedAt = data.revokedAt as Date
      row.version++
      return prismaResult(row) as never
    })
    db.userAIAgent.updateMany.mockImplementation(({ where }) => {
      const matching = rows.filter((row) => matches(row, where))
      matching.forEach((row) => {
        row.profileId = null
      })
      return prismaResult({ count: matching.length })
    })
    db.authorizationGate.findUniqueOrThrow.mockImplementation(
      ({ where }) => prismaResult({ ...gates.get(where.id!)! }) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    )
    db.authorizationGate.update.mockImplementation(({ where, data }) => {
      const gate = gates.get(where.id!)! // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      gate.open = data.open as boolean
      if (data.generation) gate.generation++
      return prismaResult({ ...gate })
    })
    db.connectionChange.create.mockImplementation(({ data }) => {
      const change = {
        ...data,
        id: 'change-' + data.connectionId,
        status: 'pending'
      } as (typeof changes)[number]
      changes.push(change)
      return prismaResult(change)
    })
    db.connectionChange.findMany.mockImplementation(({ where } = {}) =>
      prismaResult(
        changes.filter(
          (change) =>
            change.status === 'pending' &&
            (!where?.id ||
              change.id > String((where.id as Prisma.StringFilter).gt)) &&
            (!where?.connectionId ||
              (where.connectionId as Prisma.StringFilter).in?.includes(
                change.connectionId
              ))
        )
      )
    )
    db.connectionChange.findUniqueOrThrow.mockImplementation(
      ({ where }) =>
        prismaResult(changes.find((change) => change.id === where.id)!) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    )
    db.connectionChange.update.mockImplementation(({ where }) => {
      const change = changes.find((change) => change.id === where.id)!
      change.status = 'complete'
      return prismaResult(change)
    })
    db.connectionChange.count.mockImplementation(({ where } = {}) =>
      prismaResult(
        changes.filter(
          (change) =>
            change.status === 'pending' &&
            (where?.connectionId as Prisma.StringFilter).in?.includes(
              change.connectionId
            )
        ).length
      )
    )
    db.readPermit.count.mockImplementation(({ where } = {}) =>
      prismaResult(
        typeof where?.connectionId === 'string' &&
          accepted.has(where.connectionId)
          ? 1
          : 0
      )
    )
    const secret = 'synthetic-users-secret-with-at-least-32-characters'
    const retire = () =>
      createPermissionAuthority(
        { AUTH_PERMISSION_USERS_SECRET: secret } as AuthConfig,
        db
      )('/internal/permissions/retire-account', 'Bearer ' + secret, {
        userId: 'uid-b'
      })
    return { db, historical, fresh, target, accepted, gates, retire }
  }

  it.each(['same', 'recreated'])(
    'retires relinked approvals without revoking the %s UID incarnation on a different profile',
    async (incarnation) => {
      const f = retirementFixture()
      if (incarnation === 'same')
        f.fresh.firebaseCreatedAt = f.historical.firebaseCreatedAt
      const fresh = structuredClone(f.fresh)
      expect(await f.retire()).toEqual({ status: 'pending' })
      expect(
        f.db.retiredAccount.create.mock.calls.map(([args]) => args.data.userId)
      ).toEqual(['uid-b'])
      expect(f.gates.get('account:uid-a')).toEqual({
        id: 'account:uid-a',
        open: true,
        generation: 0
      })
      expect(f.gates.get('account:uid-b')?.open).toBe(false)
      expect(f.historical.revokedAt).toEqual(now)
      expect(f.historical.profileId).toBe('profile-x')
      expect(f.fresh).toEqual(fresh)
      expect(f.db.oAuthArtifact.deleteMany).not.toHaveBeenCalledWith({
        where: {
          OR: [
            { grantId: f.fresh.grantId },
            { model: 'Grant', id: f.fresh.grantId }
          ]
        }
      })
      f.accepted.clear()
      expect(await f.retire()).toEqual({ status: 'complete' })
      expect(f.historical.profileId).toBeNull()
      expect(f.target.profileId).toBeNull()
      expect(f.historical.userId).toBe('uid-a')
      expect(f.historical.firebaseCreatedAt).toBe('2026-01-01T00:00:00Z')
      expect(f.fresh).toEqual(fresh)
      expect(f.gates.get('connection:' + f.fresh.id)?.open).toBe(true)
      expect(f.db.userAIAgent.deleteMany).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'releases only settled original-identity references, pending=%s',
    async (pending) => {
      const { db } = fixture()
      db.userAIAgent.findMany.mockImplementation(({ where, select } = {}) => {
        if (where?.profile)
          return Promise.resolve([
            {
              id: 'connection-a',
              profileId: 'profile-uuid',
              userId: 'original-uid',
              firebaseCreatedAt: '2026-01-01T00:00:00Z'
            }
          ]) as never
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
        where: {
          id: 'connection-a',
          profileId: 'profile-uuid',
          userId: 'original-uid',
          firebaseCreatedAt: '2026-01-01T00:00:00Z',
          revokedAt: { not: null }
        },
        data: { profileId: null }
      })
      expect(db.userAIAgent.deleteMany).not.toHaveBeenCalled()
      expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
    }
  )
})

describe('stock client credential exchange evidence', () => {
  const payload = {
    grantId: 'grant-a',
    accountId: 'original-firebase-uid',
    clientId: 'client-a',
    aud: 'https://mcp.example/mcp',
    scope: 'journeys:read',
    iat: now.getTime() / 1000,
    exp: now.getTime() / 1000 + 300
  }

  it('keeps metadata only when a current access token is saved after consuming its grant code', async () => {
    const f = fixture()
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ consumedAt: now } as never)
    const adapters = adapterFactory(
      f.db,
      { ...config, AUTH_AUDIENCE: payload.aud },
      f.checkIdentity
    )
    await adapters('AccessToken').upsert('synthetic-token', payload, 300)
    expect(f.db.userAIAgent.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'connection-a',
        grantId: 'grant-a',
        credentialsPending: true
      },
      data: { credentialsPending: false }
    })
    expect(f.db.oAuthArtifact.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          model: 'AgentCredentialExchange',
          id: expect.any(String),
          grantId: 'grant-a',
          expiresAt: f.connection.expiresAt,
          payload: {
            userId: 'original-firebase-uid',
            createdAt: '2026-01-01T00:00:00Z',
            connectionId: 'connection-a',
            clientId: 'client-a',
            version: 1,
            exchangedAt: now.getTime()
          }
        },
        update: {}
      })
    )
    expect(f.db.oAuthArtifact.findFirst).toHaveBeenCalledWith({
      where: {
        model: 'AuthorizationCode',
        grantId: 'grant-a',
        consumedAt: { not: null }
      }
    })
  })

  it.each([
    'unconsumed-code',
    'failed-token-save',
    'wrong-audience',
    'wrong-account',
    'wrong-client',
    'no-read-scope'
  ])('does not record exchange completion for %s', async (failure) => {
    const f = fixture()
    const claims = { ...payload }
    f.db.oAuthArtifact.findFirst.mockResolvedValue({
      consumedAt: failure === 'unconsumed-code' ? null : now
    } as never)
    if (failure === 'failed-token-save')
      f.db.oAuthArtifact.upsert.mockRejectedValue(new Error('failed'))
    if (failure === 'wrong-audience') claims.aud = 'https://other.example/mcp'
    if (failure === 'wrong-account') claims.accountId = 'bob'
    if (failure === 'wrong-client') claims.clientId = 'other'
    if (failure === 'no-read-scope') claims.scope = 'openid'
    const adapters = adapterFactory(
      f.db,
      { ...config, AUTH_AUDIENCE: payload.aud },
      f.checkIdentity
    )
    const result = adapters('AccessToken').upsert(
      'synthetic-token',
      claims,
      300
    )
    if (failure === 'failed-token-save')
      await expect(result).rejects.toThrow('failed')
    else await result
    expect(f.db.userAIAgent.updateMany).not.toHaveBeenCalled()
    expect(
      f.db.oAuthArtifact.upsert.mock.calls.some(
        ([args]) => args.create.model === 'AgentCredentialExchange'
      )
    ).toBe(false)
  })
})
