import { mockDeep } from 'vitest-mock-extended'

import { createBannerSetup } from './bannerSetup'
import type { AuthConfig } from './config'
import type { Identity } from './identity'
import { type Database, databaseTime } from './store'

vi.mock('./store', async (original) => ({
  ...(await original<typeof import('./store')>()),
  databaseTime: vi.fn(),
  captureGates: vi.fn().mockResolvedValue([]),
  lockGates: vi.fn()
}))
const now = new Date('2026-12-11T12:00:00Z')
const evidence = { userId: 'alice', createdAt: 'created', authTime: 1 }
const attemptId = '78738afe-ed11-4af7-9a14-31b8b67aed89'
function fixture() {
  const db = mockDeep<Database>()
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: Database) => Promise<unknown>)(db)
  )
  vi.mocked(databaseTime).mockResolvedValue(now)
  const connection = {
    id: 'new-connection',
    grantId: 'fresh-grant',
    clientId: 'client',
    userId: 'alice',
    firebaseCreatedAt: 'created',
    environment: 'local',
    version: 2,
    mode: 'edit',
    expiresAt: new Date(now.getTime() + 3600000),
    revokedAt: null,
    credentialsPending: false
  }
  const record = {
    model: 'AgentBannerSetup',
    id: attemptId,
    grantId: null,
    uid: null,
    userCode: null,
    consumedAt: null,
    expiresAt: new Date(now.getTime() + 3600000),
    payload: {
      userId: 'alice',
      createdAt: 'created',
      startedAt: now.getTime() - 60000,
      connections: [] as Array<{
        id: string
        grantId: string
        mode: string
        active: boolean
      }>
    }
  }
  db.userAIAgent.findMany.mockResolvedValue([connection] as never)
  db.userAIAgent.findUnique.mockResolvedValue(connection as never)
  db.oAuthArtifact.findUnique.mockResolvedValue(record)
  db.oAuthArtifact.upsert.mockResolvedValue(record)
  db.oAuthArtifact.updateMany.mockResolvedValue({ count: 1 })
  const identity = {
    check: vi.fn().mockResolvedValue(undefined)
  } as unknown as Identity
  const service = createBannerSetup(
    { AUTH_ENVIRONMENT: 'local' } as AuthConfig,
    db,
    identity
  )
  return { db, connection, record, identity, service }
}

describe('banner-started connection completion', () => {
  it('records the account and server-time baseline once and preserves it on retry', async () => {
    const f = fixture()
    await f.service.start(evidence, attemptId)
    expect(f.db.oAuthArtifact.upsert).toHaveBeenCalledWith({
      where: { model_id: { model: 'AgentBannerSetup', id: attemptId } },
      create: expect.objectContaining({
        payload: {
          userId: 'alice',
          createdAt: 'created',
          startedAt: now.getTime(),
          connections: [
            {
              id: 'new-connection',
              grantId: 'fresh-grant',
              mode: 'edit',
              active: true
            }
          ]
        }
      }),
      update: {}
    })
  })

  it('does not complete for an Active row or consent alone', async () => {
    const f = fixture()
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })

  it.each(['AgentCompletion', 'AgentCredentialExchange'])(
    'consumes a fresh %s for a new connection and returns only metadata',
    async (model) => {
      const f = fixture()
      f.db.oAuthArtifact.findFirst.mockImplementation(
        (args) =>
          Promise.resolve(
            args?.where?.model === model
              ? { id: 'receipt', consumedAt: now }
              : null
          ) as never
      )
      expect(await f.service.complete(evidence, attemptId)).toEqual({
        completed: true,
        connectionId: 'new-connection',
        mode: 'edit'
      })
      expect(f.db.oAuthArtifact.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          model,
          grantId: 'fresh-grant',
          expiresAt: { gt: now },
          AND: expect.arrayContaining([
            { payload: { path: ['userId'], equals: 'alice' } },
            { payload: { path: ['createdAt'], equals: 'created' } },
            { payload: { path: ['connectionId'], equals: 'new-connection' } },
            { payload: { path: ['version'], equals: 2 } },
            {
              payload: {
                path: [
                  model === 'AgentCompletion' ? 'verifiedAt' : 'exchangedAt'
                ],
                gte: now.getTime() - 60000,
                lte: now.getTime()
              }
            }
          ])
        })
      })
      const query = f.db.oAuthArtifact.findFirst.mock.calls.find(
        ([args]) => args?.where?.model === model
      )?.[0]
      expect(query?.where).not.toHaveProperty('consumedAt')
    }
  )

  it('requires a changed grant and edit access to complete a previously active View-only upgrade', async () => {
    const f = fixture()
    f.record.payload.connections = [
      { id: 'new-connection', grantId: 'old-grant', mode: 'view', active: true }
    ]
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
    expect(await f.service.complete(evidence, attemptId)).toMatchObject({
      completed: true
    })
    f.connection.grantId = 'old-grant'
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
  })

  it.each(['view', 'edit'])(
    'ignores a previously active %s connection even with a fresh helper callback',
    async (mode) => {
      const f = fixture()
      f.connection.mode = mode
      f.record.payload.connections = [
        { id: 'new-connection', grantId: 'fresh-grant', mode, active: true }
      ]
      f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
      expect(await f.service.complete(evidence, attemptId)).toEqual({
        completed: false
      })
    }
  )

  it('does not treat renewal of existing edit access as a new connection', async () => {
    const f = fixture()
    f.record.payload.connections = [
      { id: 'new-connection', grantId: 'old-grant', mode: 'edit', active: true }
    ]
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
  })

  it.each([
    'expired',
    'consumed',
    'other-account',
    'recreated-account',
    'future'
  ])('ignores a %s attempt', async (failure) => {
    const f = fixture()
    if (failure === 'expired') f.record.expiresAt = new Date(now.getTime() - 1)
    if (failure === 'consumed') Object.assign(f.record, { consumedAt: now })
    if (failure === 'other-account') f.record.payload.userId = 'bob'
    if (failure === 'recreated-account') f.record.payload.createdAt = 'old'
    if (failure === 'future') f.record.payload.startedAt = now.getTime() + 1
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    'revoked',
    'expired',
    'credentials-pending',
    'change-pending',
    'other-account',
    'other-environment'
  ])('rejects a %s connection', async (failure) => {
    const f = fixture()
    if (failure === 'revoked') Object.assign(f.connection, { revokedAt: now })
    if (failure === 'expired') f.connection.expiresAt = now
    if (failure === 'credentials-pending')
      f.connection.credentialsPending = true
    if (failure === 'change-pending')
      f.db.connectionChange.findFirst.mockResolvedValue({
        id: 'pending'
      } as never)
    if (failure === 'other-account') f.connection.userId = 'bob'
    if (failure === 'other-environment') f.connection.environment = 'stage'
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })

  it('checks current identity before returning completion metadata', async () => {
    const f = fixture()
    vi.mocked(f.identity.check).mockRejectedValue(new Error('retired'))
    await expect(f.service.complete(evidence, attemptId)).rejects.toThrow(
      'retired'
    )
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })

  it('allows only one acknowledgement across concurrent Admin resumes', async () => {
    const f = fixture()
    f.db.oAuthArtifact.findFirst.mockResolvedValue({ id: 'receipt' } as never)
    f.db.oAuthArtifact.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 })
    expect(await f.service.complete(evidence, attemptId)).toMatchObject({
      completed: true
    })
    expect(await f.service.complete(evidence, attemptId)).toEqual({
      completed: false
    })
  })
})
