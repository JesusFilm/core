import { createHmac } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/auth/client'

type AgentConnection = Prisma.AgentConnectionGetPayload<Record<string, never>>
type AgentRenewalReview = Prisma.AgentRenewalReviewGetPayload<
  Record<string, never>
>

import type { AuthConfig } from './config'
import { createConnectionManagement } from './connections'
import type { Identity } from './identity'
import { type Database, databaseTime, digest } from './store'

vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  databaseTime: vi.fn(),
  captureGates: vi.fn().mockResolvedValue([]),
  lockGates: vi.fn(),
  audit: vi.fn()
}))
vi.mock('./eligibility', () => ({
  createEligibilityReader: () => async () => ({
    journeys: [{ id: 'draft', canEdit: true }],
    pending: new Set()
  })
}))
vi.mock('./withdrawal', () => ({ reconcileConnectionChanges: vi.fn() }))

const now = new Date('2026-12-01T08:00:00.000Z')
const config = {
  AUTH_AUDIENCE: 'https://mcp.example/mcp',
  AUTH_ENVIRONMENT: 'local',
  AUTH_COOKIE_KEYS: ['synthetic-cookie-signing-key-longer-than-32']
} as AuthConfig
const evidence = {
  userId: 'owner',
  authTime: 1796112000,
  createdAt: '2026-01-01T00:00:00.000Z'
}
const csrf = 'synthetic-csrf-value-longer-than-32-characters'
const payload = Buffer.from(
  JSON.stringify({ ...evidence, csrf, expiresAt: now.getTime() + 600000 })
).toString('base64url')
const cookie = `${payload}.${createHmac('sha256', config.AUTH_COOKIE_KEYS[0]).update(payload).digest('base64url')}`
const reviewToken = 'synthetic-review-token-longer-than-32-characters'

function fixture() {
  const db = mockDeep<Database>()
  const connection = {
    id: 'connection',
    grantId: 'old-grant',
    userId: evidence.userId,
    clientId: 'sdk-client',
    environment: 'local',
    mode: 'view',
    journeyIds: ['draft'],
    version: 1,
    expiresAt: new Date(now.getTime() - 1000),
    firebaseCreatedAt: evidence.createdAt,
    historyGeneration: 0,
    revokedAt: null
  } as AgentConnection
  const review = {
    id: digest(reviewToken),
    connectionId: connection.id,
    connectionVersion: 1,
    userId: evidence.userId,
    clientId: connection.clientId,
    sessionHash: digest(cookie),
    duration: 'week',
    validUntil: new Date(now.getTime() + 60000),
    consumedAt: null
  } as AgentRenewalReview
  db.agentConnection.findFirst.mockResolvedValue(connection)
  db.agentConnection.findUniqueOrThrow.mockResolvedValue(connection)
  db.agentRenewalReview.findUnique.mockResolvedValue(review)
  db.oAuthArtifact.findUnique.mockResolvedValue({
    payload: {
      openid: { scope: 'journeys:read' },
      resources: { [config.AUTH_AUDIENCE]: 'journeys:read' }
    }
  } as never)
  db.$transaction.mockImplementation(
    async (callback) =>
      (callback as (tx: Database) => Promise<unknown>)(db) as never
  )
  const grant = {
    addOIDCScope: vi.fn(),
    addResourceScope: vi.fn(),
    rejectOIDCScope: vi.fn(),
    rejectResourceScope: vi.fn(),
    save: vi.fn().mockResolvedValue('replacement-grant')
  }
  const provider = {
    Grant: vi.fn(function () {
      return grant
    })
  } as unknown as OidcProvider
  const identity = {
    authenticate: vi.fn().mockResolvedValue(evidence),
    check: vi.fn()
  } as Identity
  const manage = createConnectionManagement(
    config,
    db,
    identity,
    vi.fn(),
    provider
  )
  const approve = () =>
    manage(
      '/connections/connection/approve',
      'Bearer synthetic-owner',
      cookie,
      { csrf, clientId: 'sdk-client', expectedVersion: 1, reviewToken }
    )
  return { db, connection, review, grant, approve }
}

describe('scope-preserving explicit renewal', () => {
  beforeEach(() => vi.mocked(databaseTime).mockResolvedValue(now))

  it('rotates credentials while retaining a read-only authorization request', async () => {
    const { approve, db, grant } = fixture()
    await approve()
    expect(grant.addOIDCScope).toHaveBeenCalledWith('journeys:read')
    expect(grant.addResourceScope).toHaveBeenCalledWith(
      config.AUTH_AUDIENCE,
      'journeys:read'
    )
    expect(grant.save).toHaveBeenCalledTimes(1)
    expect(db.oAuthArtifact.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [{ grantId: 'old-grant' }, { model: 'Grant', id: 'old-grant' }]
      }
    })
    expect(db.agentConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grantId: 'replacement-grant',
          credentialsPending: true,
          version: { increment: 1 },
          expiresAt: new Date('2026-12-08T08:00:00.000Z')
        })
      })
    )
  })

  it('can renew after expired grant cleanup without inferring scopes from mode', async () => {
    const { approve, db, grant } = fixture()
    db.oAuthArtifact.findUnique.mockResolvedValue(null)
    await approve()
    expect(grant.save).toHaveBeenCalledTimes(1)
    expect(grant.addOIDCScope).not.toHaveBeenCalled()
    expect(grant.addResourceScope).not.toHaveBeenCalled()
    expect(db.agentConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ credentialsPending: true })
      })
    )
  })

  it.each([
    'userId',
    'clientId',
    'sessionHash',
    'connectionId',
    'connectionVersion',
    'consumedAt'
  ] as const)(
    'rejects a changed or consumed renewal binding: %s',
    async (field) => {
      const { approve, review, grant } = fixture()
      Object.assign(review, {
        [field]:
          field === 'connectionVersion'
            ? 2
            : field === 'consumedAt'
              ? now
              : 'tampered'
      })
      await expect(approve()).rejects.toMatchObject({ status: 409 })
      expect(grant.save).not.toHaveBeenCalled()
    }
  )

  it('checks the review deadline again after lock waits', async () => {
    const { approve, review, grant } = fixture()
    vi.mocked(databaseTime)
      .mockResolvedValueOnce(now)
      .mockResolvedValueOnce(now)
      .mockResolvedValueOnce(review.validUntil)
    await expect(approve()).rejects.toMatchObject({ status: 409 })
    expect(grant.save).not.toHaveBeenCalled()
  })
})
