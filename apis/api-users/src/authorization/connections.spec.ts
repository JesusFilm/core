import { createHmac } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import type { Prisma } from '@core/prisma/users/authorizationClient'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import type { AuthConfig } from './config'
import { createConnectionManagement } from './connections'
import type { Identity } from './identity'
import { type Database, databaseTime, digest, lockGates } from './store'

type UserAIAgent = Prisma.UserAIAgentGetPayload<Record<string, never>>
type AgentRenewalReview = Prisma.AgentRenewalReviewGetPayload<
  Record<string, never>
>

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

function fixture(at = now) {
  const payload = Buffer.from(
    JSON.stringify({ ...evidence, csrf, expiresAt: at.getTime() + 600000 })
  ).toString('base64url')
  const cookie = `${payload}.${createHmac('sha256', config.AUTH_COOKIE_KEYS[0]).update(payload).digest('base64url')}`
  const db = mockDeep<Database>()
  db.$queryRaw.mockResolvedValue([{ time: at }])
  const connection = {
    id: 'connection',
    grantId: 'old-grant',
    userId: evidence.userId,
    clientId: 'sdk-client',
    displayName: null,
    environment: 'local',
    mode: 'view',
    policy: 'fixed-journeys',
    policyVersion: 1,
    journeyIds: ['draft'],
    version: 1,
    expiresAt: new Date(at.getTime() - 1000),
    firebaseCreatedAt: evidence.createdAt,
    historyGeneration: 0,
    revokedAt: null
  } as UserAIAgent
  const review = {
    id: digest(reviewToken),
    connectionId: connection.id,
    connectionVersion: 1,
    userId: evidence.userId,
    clientId: connection.clientId,
    sessionHash: digest(cookie),
    duration: 'week',
    validUntil: new Date(at.getTime() + 60000),
    consumedAt: null
  } as AgentRenewalReview
  db.userAIAgent.findFirst.mockResolvedValue(connection)
  db.userAIAgent.findUniqueOrThrow.mockResolvedValue(connection)
  db.agentRenewalReview.findUnique.mockResolvedValue(review)
  db.connectionChange.findMany.mockResolvedValue([])
  db.authorizationGate.update.mockResolvedValue({ generation: 1 } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  const change = { id: 'change', status: 'pending', version: 2 }
  db.connectionChange.create.mockResolvedValue(change as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.connectionChange.findUniqueOrThrow.mockResolvedValue(change as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.oAuthArtifact.findUnique.mockResolvedValue({
    payload: {
      openid: { scope: 'journeys:read' },
      resources: { [config.AUTH_AUDIENCE]: 'journeys:read' }
    }
  } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: Database) => Promise<unknown>)(db)
  )
  const grant = {
    addOIDCScope: vi.fn(),
    addResourceScope: vi.fn(),
    rejectOIDCScope: vi.fn(),
    rejectResourceScope: vi.fn(),
    save: vi.fn().mockResolvedValue('replacement-grant')
  }
  const provider = {
    Client: { find: vi.fn().mockResolvedValue({ clientName: '  Codex  ' }) },
    Grant: vi.fn(function () {
      return grant
    })
  } as unknown as OidcProvider
  const identity = {
    authenticate: vi.fn().mockResolvedValue(evidence),
    check: vi.fn().mockResolvedValue(undefined)
  } as Identity
  const eligibility = vi.fn().mockResolvedValue([])
  const membership = vi.fn().mockResolvedValue({
    journeys: [],
    snapshot: 'a'.repeat(64),
    nextCursor: null
  })
  const manage = createConnectionManagement(
    config,
    db,
    identity,
    eligibility,
    provider,
    membership
  )
  const approve = () =>
    manage(
      '/connections/connection/approve',
      'Bearer synthetic-owner',
      cookie,
      { csrf, clientId: 'sdk-client', expectedVersion: 1, reviewToken }
    )
  const request = (action: string, extra: Record<string, unknown> = {}) =>
    manage(
      `/connections/connection/${action}`,
      'Bearer synthetic-owner',
      cookie,
      { csrf, clientId: 'sdk-client', expectedVersion: 1, ...extra }
    )
  return {
    db,
    connection,
    review,
    grant,
    approve,
    request,
    manage,
    eligibility,
    identity,
    membership,
    provider
  }
}

describe('connection names', () => {
  beforeEach(() => {
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

  it('uses issuer client metadata and returns a separate per-connection override', async () => {
    const { manage, db, connection } = fixture()
    db.userAIAgent.findMany.mockResolvedValue([connection])
    const result = await manage(
      '/connections',
      'Bearer synthetic-owner',
      undefined,
      {}
    )
    expect(result.body).toMatchObject({
      connections: [
        {
          id: 'connection',
          clientId: 'sdk-client',
          clientName: 'Codex',
          displayName: null
        }
      ]
    })
  })

  it.each([
    undefined,
    null,
    '',
    '   ',
    'a'.repeat(121),
    'Codex\nclient',
    'Codex\u202Eclient',
    42
  ])(
    'leaves the short-ID fallback available for unusable client metadata %j',
    async (clientName) => {
      const { manage, db, connection, provider } = fixture()
      vi.mocked(provider.Client.find).mockResolvedValue({ clientName } as never)
      db.userAIAgent.findMany.mockResolvedValue([connection])
      expect(
        (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
          .body
      ).toMatchObject({
        connections: [{ clientName: null, displayName: null }]
      })
    }
  )

  it('keeps management available when client metadata is no longer retained or cannot be resolved', async () => {
    const { manage, db, connection, provider } = fixture()
    db.userAIAgent.findMany.mockResolvedValue([connection])
    vi.mocked(provider.Client.find)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('metadata unavailable'))
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
          .body
      ).toMatchObject({ connections: [{ clientName: null }] })
    }
  })

  it('renames two connections from one client independently and resets only the chosen label', async () => {
    const { db, manage, connection } = fixture()
    const other = {
      ...connection,
      id: 'other-connection',
      grantId: 'other-grant'
    }
    const rows = [connection, other]
    db.userAIAgent.findMany.mockResolvedValue(rows)
    db.userAIAgent.findFirst.mockImplementation(
      (args) =>
        Promise.resolve(
          rows.find(({ id }) => id === args?.where?.id) ?? null
        ) as ReturnType<Database['userAIAgent']['findFirst']>
    )
    db.userAIAgent.findUniqueOrThrow.mockImplementation(
      ({ where }) =>
        Promise.resolve(rows.find(({ id }) => id === where.id)!) as ReturnType<
          Database['userAIAgent']['findUniqueOrThrow']
        >
    )
    db.userAIAgent.update.mockImplementation(({ where, data }) => {
      const row = rows.find(({ id }) => id === where.id)!
      Object.assign(row, data)
      return Promise.resolve(row) as ReturnType<
        Database['userAIAgent']['update']
      >
    })
    const before = rows.map((row) => ({ ...row }))
    for (const [id, name] of [
      ['connection', '  Codex on Mac  '],
      ['other-connection', 'Codex on PC']
    ]) {
      await manage(
        `/connections/${id}/name`,
        'Bearer synthetic-owner',
        cookie,
        {
          csrf,
          clientId: connection.clientId,
          expectedVersion: 1,
          operation: 'rename',
          name
        }
      )
    }
    expect(
      (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
        .body
    ).toMatchObject({
      connections: [
        { displayName: 'Codex on Mac' },
        { displayName: 'Codex on PC' }
      ]
    })
    await manage(
      '/connections/connection/name',
      'Bearer synthetic-owner',
      cookie,
      {
        csrf,
        clientId: connection.clientId,
        expectedVersion: 1,
        operation: 'reset'
      }
    )
    expect(
      (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
        .body
    ).toMatchObject({
      connections: [
        { clientName: 'Codex', displayName: null },
        { displayName: 'Codex on PC' }
      ]
    })
    expect(rows).toEqual([
      { ...before[0], displayName: null },
      { ...before[1], displayName: 'Codex on PC' }
    ])
    expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
    expect(db.authorizationGate.update).not.toHaveBeenCalled()
    expect(db.readPermit.deleteMany).not.toHaveBeenCalled()
    expect(db.agentRenewalReview.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    {},
    { operation: 'rename' },
    { operation: 'rename', name: null },
    { operation: 'rename', name: 4 },
    { operation: 'rename', name: '' },
    { operation: 'rename', name: '   ' },
    { operation: 'rename', name: 'a'.repeat(121) },
    { operation: 'rename', name: 'a\u0000b' },
    { operation: 'rename', name: 'a\nb' },
    { operation: 'reset', name: 'ignored' },
    { operation: 'delete' }
  ])('rejects malformed or blank naming requests %j', async (input) => {
    const { request, db } = fixture()
    await expect(request('name', input)).rejects.toThrow()
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })

  it('normalizes Unicode and treats owner and client names as plain text', async () => {
    const { request, db, manage, connection, provider } = fixture()
    await request('name', {
      operation: 'rename',
      name: '  Cafe\u0301 <b>Mac</b>  '
    })
    expect(db.userAIAgent.update).toHaveBeenCalledWith({
      where: { id: connection.id },
      data: { displayName: 'Café <b>Mac</b>' }
    })
    vi.mocked(provider.Client.find).mockResolvedValue({
      clientName: '<b>Codex</b>'
    } as never)
    db.userAIAgent.findMany.mockResolvedValue([connection])
    expect(
      (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
        .body
    ).toMatchObject({ connections: [{ clientName: '<b>Codex</b>' }] })
  })

  it.each(['rename', 'reset'])(
    'rejects another account trying to %s a connection',
    async (operation) => {
      const { request, db } = fixture()
      db.userAIAgent.findFirst.mockResolvedValue(null)
      await expect(
        request('name', {
          operation,
          ...(operation === 'rename' ? { name: 'Stolen' } : {})
        })
      ).rejects.toMatchObject({ status: 403 })
      expect(db.userAIAgent.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'connection',
          userId: 'owner',
          clientId: 'sdk-client',
          environment: 'local'
        }
      })
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    { userId: 'another-owner' },
    { clientId: 'other-client' },
    { environment: 'stage' },
    { firebaseCreatedAt: 'another-account' }
  ])(
    'rechecks owner and environment bindings after locking %j',
    async (changed) => {
      const { request, db, connection } = fixture()
      db.userAIAgent.findUniqueOrThrow.mockResolvedValue({
        ...connection,
        ...changed
      })
      await expect(
        request('name', { operation: 'rename', name: 'Mac' })
      ).rejects.toMatchObject({ status: 403 })
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
    }
  )

  it.each([{ version: 2 }, { revokedAt: now }])(
    'rejects stale or unavailable rows after locking %j',
    async (changed) => {
      const { request, db, connection } = fixture()
      db.userAIAgent.findUniqueOrThrow.mockResolvedValue({
        ...connection,
        ...changed
      })
      await expect(
        request('name', { operation: 'reset' })
      ).rejects.toMatchObject({ status: 409 })
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
    }
  )

  it('rejects pending changes and sessions that expire while waiting for the row lock', async () => {
    const { request, db } = fixture()
    db.connectionChange.findFirst.mockResolvedValueOnce({
      status: 'pending'
    } as never)
    await expect(request('name', { operation: 'reset' })).rejects.toMatchObject(
      { status: 409 }
    )
    vi.mocked(databaseTime)
      .mockResolvedValueOnce(now)
      .mockResolvedValueOnce(new Date(now.getTime() + 600001))
    await expect(request('name', { operation: 'reset' })).rejects.toMatchObject(
      { status: 409 }
    )
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })

  it('requires the current signed-in session, CSRF and eligible identity', async () => {
    const { request, manage, identity, db } = fixture()
    const input = {
      csrf,
      expectedVersion: 1,
      clientId: 'sdk-client',
      operation: 'reset'
    }
    await expect(
      manage(
        '/connections/connection/name',
        'Bearer synthetic-owner',
        undefined,
        input
      )
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      request('name', { operation: 'reset', csrf: 'x'.repeat(40) })
    ).rejects.toMatchObject({ status: 403 })
    vi.mocked(identity.authenticate).mockResolvedValueOnce({
      ...evidence,
      userId: 'bob'
    })
    await expect(request('name', { operation: 'reset' })).rejects.toMatchObject(
      { status: 403 }
    )
    vi.mocked(identity.check).mockRejectedValueOnce(
      new Error('Account disabled')
    )
    await expect(request('name', { operation: 'reset' })).rejects.toThrow(
      'Account disabled'
    )
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })
})

describe('scope-preserving explicit renewal', () => {
  beforeEach(() => {
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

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
    expect(db.userAIAgent.update).toHaveBeenCalledWith(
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
    expect(db.userAIAgent.update).toHaveBeenCalledWith(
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

describe('personal dynamic connection management', () => {
  beforeEach(() => {
    vi.mocked(databaseTime).mockReset().mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

  function dynamicFixture(at = now) {
    const f = fixture(at)
    Object.assign(f.connection, dynamicPolicy, { journeyIds: [] })
    return f
  }

  it.each([
    ['day', '2026-12-02T08:00:00.000Z'],
    ['week', '2026-12-08T08:00:00.000Z'],
    ['month', '2027-01-01T08:00:00.000Z'],
    ['year', '2027-12-01T08:00:00.000Z']
  ])(
    'reviews and approves %s renewal with an empty membership',
    async (duration, expiry) => {
      const { request, approve, review, db, eligibility } = dynamicFixture()
      review.duration = duration
      const result = await request('review', { duration })
      expect(result.body).toMatchObject({ previewExpiresAt: expiry })
      await approve()
      expect(eligibility).toHaveBeenCalledWith(
        'synthetic-owner',
        evidence.userId,
        true
      )
      const update = db.userAIAgent.update.mock.calls.at(-1)?.[0].data
      expect(update).toMatchObject({ expiresAt: new Date(expiry) })
      expect(update).not.toHaveProperty('policy')
      expect(update).not.toHaveProperty('journeyIds')
      expect(update?.historyGeneration).toBeUndefined()
    }
  )

  it.each([
    ['2028-01-31T08:00:00.000Z', 'month', '2028-02-29T08:00:00.000Z'],
    ['2028-02-29T08:00:00.000Z', 'year', '2029-02-28T08:00:00.000Z']
  ])(
    'starts a calendar renewal at approval on %s',
    async (approved, duration, expiry) => {
      const approvalTime = new Date(approved)
      const { approve, review, connection, db } = dynamicFixture(approvalTime)
      connection.expiresAt = new Date('2029-12-31T00:00:00.000Z')
      review.duration = duration
      vi.mocked(databaseTime).mockResolvedValue(approvalTime)
      await approve()
      expect(
        db.userAIAgent.update.mock.calls.at(-1)?.[0].data.expiresAt
      ).toEqual(new Date(expiry))
    }
  )

  it('uses the approval clock and deliberately shortens early renewal', async () => {
    const { approve, review, connection, db } = dynamicFixture()
    connection.expiresAt = new Date('2027-12-01T00:00:00.000Z')
    review.duration = 'day'
    const approvedAt = new Date(now.getTime() + 30000)
    vi.mocked(databaseTime)
      .mockResolvedValueOnce(now)
      .mockResolvedValueOnce(now)
      .mockResolvedValue(approvedAt)
    await approve()
    expect(db.userAIAgent.update.mock.calls.at(-1)?.[0].data).toMatchObject({
      approvedAt,
      expiresAt: new Date('2026-12-02T08:00:30.000Z')
    })
  })

  it.each([29, 30, 31])(
    'preserves or retires history generation at %i days after expiry',
    async (days) => {
      const { approve, connection, db } = dynamicFixture()
      connection.expiresAt = new Date(now.getTime() - days * 86400000)
      await approve()
      expect(
        db.userAIAgent.update.mock.calls.at(-1)?.[0].data.historyGeneration
      ).toEqual(days >= 30 ? { increment: 1 } : undefined)
      expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
    }
  )

  it('reviews only a mode, never a dynamic membership snapshot or expiry change', async () => {
    const { request, db, connection } = dynamicFixture()
    connection.mode = 'edit'
    const result = await request('access-review', {
      mode: 'view',
      journeyIds: []
    })
    expect(result.body).toMatchObject({
      ...dynamicPolicy,
      mode: 'view',
      journeys: [],
      expiresAt: connection.expiresAt.toISOString()
    })
    expect(db.agentAccessReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ journeyIds: [], mode: 'view' })
      })
    )
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
    await expect(
      request('access-review', { mode: 'edit', journeyIds: ['injected'] })
    ).rejects.toMatchObject({ status: 400 })
  })

  it('requires explicit bound approval and current profile for a mode increase', async () => {
    const { request, db, eligibility, grant } = dynamicFixture()
    await expect(
      request('access-approve', { reviewToken })
    ).rejects.toMatchObject({ status: 409 })
    expect(grant.save).not.toHaveBeenCalled()
    db.agentAccessReview.findUnique.mockResolvedValue({
      connectionId: 'connection',
      connectionVersion: 1,
      userId: evidence.userId,
      clientId: 'sdk-client',
      sessionHash: digest(cookie),
      mode: 'edit',
      journeyIds: [],
      consumedAt: null
    } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    eligibility.mockRejectedValue(new Error('Profile no longer eligible'))
    await expect(request('access-approve', { reviewToken })).rejects.toThrow(
      'Profile no longer eligible'
    )
    expect(grant.save).not.toHaveBeenCalled()
  })

  it('reduces mode without owning-API availability and preserves expiry, history and replay storage', async () => {
    const { request, connection, db, eligibility } = dynamicFixture()
    connection.mode = 'edit'
    const accessReview = {
      id: digest(reviewToken),
      connectionId: 'connection',
      connectionVersion: 1,
      userId: evidence.userId,
      clientId: 'sdk-client',
      sessionHash: digest(cookie),
      mode: 'view',
      journeyIds: [],
      consumedAt: null,
      validUntil: new Date(now.getTime() + 60000)
    }
    db.agentAccessReview.findUnique.mockResolvedValue(accessReview)
    db.agentAccessReview.findUniqueOrThrow.mockResolvedValue(accessReview)
    eligibility.mockRejectedValue(new Error('Owning service unavailable'))
    expect(
      (await request('access-approve', { reviewToken })).body
    ).toMatchObject({ status: 'pending', version: 2 })
    expect(eligibility).not.toHaveBeenCalled()
    expect(db.userAIAgent.update.mock.calls.at(-1)?.[0].data).toEqual({
      version: { increment: 1 },
      mode: 'view'
    })
    expect(db.authorizationGate.update).toHaveBeenCalledWith({
      where: { id: 'connection:connection' },
      data: { open: false, generation: { increment: 1 } }
    })
    expect(db.readPermit.deleteMany).not.toHaveBeenCalled()
    expect(db.connectionHistoryPurge.upsert).not.toHaveBeenCalled()
  })

  it.each(['review', 'access-review', 'members', 'disconnect'])(
    'binds %s to the owner, client and environment before data access',
    async (action) => {
      const { request, db, membership, eligibility } = dynamicFixture()
      db.userAIAgent.findFirst.mockResolvedValue(null)
      await expect(
        request(
          action,
          action === 'review'
            ? { duration: 'week' }
            : action === 'access-review'
              ? { mode: 'edit', journeyIds: [] }
              : {}
        )
      ).rejects.toMatchObject({ status: 403 })
      expect(db.userAIAgent.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'connection',
          userId: evidence.userId,
          clientId: 'sdk-client',
          environment: 'local'
        }
      })
      expect(membership).not.toHaveBeenCalled()
      expect(eligibility).not.toHaveBeenCalled()
    }
  )

  it.each(['review', 'approve', 'access-review', 'disconnect', 'members'])(
    'denies stale or withdrawn %s without reopening it',
    async (action) => {
      const { request, connection, db } = dynamicFixture()
      connection.revokedAt = now
      await expect(
        request(action, {
          ...(action === 'review'
            ? { duration: 'week' }
            : action === 'access-review'
              ? { mode: 'edit', journeyIds: [] }
              : action === 'approve'
                ? { reviewToken }
                : {})
        })
      ).rejects.toMatchObject({ status: 409 })
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
    }
  )

  it('rechecks version under the renewal lock after a concurrent disconnect', async () => {
    const { approve, db, grant, connection } = dynamicFixture()
    db.userAIAgent.findUniqueOrThrow.mockResolvedValue({
      ...connection,
      version: 2,
      revokedAt: now
    })
    await expect(approve()).rejects.toMatchObject({ status: 409 })
    expect(grant.save).not.toHaveBeenCalled()
  })

  it('lists policy metadata without treating stored IDs as dynamic membership', async () => {
    const { manage, db, connection } = dynamicFixture()
    db.userAIAgent.findMany.mockResolvedValue([connection])
    const result = await manage(
      '/connections',
      'Bearer synthetic-owner',
      undefined,
      {}
    )
    expect(result.body).toMatchObject({
      connections: [
        { ...dynamicPolicy, id: 'connection', journeys: [], status: 'expired' }
      ]
    })
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })

  it('revalidates current members and returns a bounded page without team identities or changing consent', async () => {
    const { request, membership, db } = dynamicFixture()
    membership.mockResolvedValue({
      journeys: [{ id: 'enabled', teamId: 'team', title: 'Current title' }],
      snapshot: 'a'.repeat(64),
      nextCursor: 'signed-next'
    })
    const result = await request('members', { cursor: 'signed-current' })
    expect(membership).toHaveBeenCalledTimes(2)
    expect(membership.mock.calls[0]).toEqual([
      'synthetic-owner',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      'signed-current'
    ])
    expect(result.body).toMatchObject({
      journeys: [{ id: 'enabled', title: 'Current title' }],
      nextCursor: 'signed-next'
    })
    expect(result.body).not.toHaveProperty('journeys.0.teamId')
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
  })

  it('discards member titles after permission loss or a changed generation during output', async () => {
    const { request, membership } = dynamicFixture()
    membership.mockResolvedValueOnce({
      journeys: [{ id: 'removed', teamId: 'team', title: 'Private title' }],
      snapshot: 'a'.repeat(64),
      nextCursor: null
    })
    await expect(request('members')).rejects.toMatchObject({ status: 409 })
    vi.mocked(lockGates).mockRejectedValue(new Error('Generation changed'))
    await expect(request('members')).rejects.toThrow('Generation changed')
  })

  it('fails closed on unsupported policy versions while permitting explicit disconnect', async () => {
    const { request, connection } = dynamicFixture()
    connection.policyVersion = 2
    await expect(request('review', { duration: 'week' })).rejects.toMatchObject(
      { status: 403 }
    )
    await expect(request('disconnect')).resolves.toMatchObject({
      body: { status: 'pending' }
    })
  })
})

describe('completion management', () => {
  it('requires the account management cookie and CSRF before consuming completion', async () => {
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
    const { manage, db } = fixture()
    await expect(
      manage('/connections/completion', 'Bearer synthetic-owner', undefined, {
        csrf
      })
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      manage('/connections/completion', 'Bearer synthetic-owner', cookie, {
        csrf: 'incorrect-csrf-value-longer-than-32'
      })
    ).rejects.toMatchObject({ status: 403 })
    expect(db.oAuthArtifact.findMany).not.toHaveBeenCalled()
    db.oAuthArtifact.findMany.mockResolvedValue([])
    expect(
      await manage(
        '/connections/completion',
        'Bearer synthetic-owner',
        cookie,
        {
          csrf
        }
      )
    ).toEqual({ body: { connectionIds: [] } })
  })
})

describe('banner setup management', () => {
  it.each(['/connections/banner-start', '/connections/banner-completion'])(
    'requires the account cookie and CSRF for %s',
    async (path) => {
      vi.mocked(databaseTime).mockResolvedValue(now)
      vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
      const { manage, db } = fixture()
      const attemptId = '78738afe-ed11-4af7-9a14-31b8b67aed89'
      await expect(
        manage(path, 'Bearer synthetic-owner', undefined, { csrf, attemptId })
      ).rejects.toMatchObject({ status: 403 })
      await expect(
        manage(path, 'Bearer synthetic-owner', cookie, {
          csrf: 'incorrect-csrf-value-longer-than-32',
          attemptId
        })
      ).rejects.toMatchObject({ status: 403 })
      expect(db.oAuthArtifact.upsert).not.toHaveBeenCalled()
      expect(db.oAuthArtifact.findUnique).not.toHaveBeenCalled()
    }
  )
})

describe('owner connection visibility', () => {
  beforeEach(() => {
    vi.mocked(databaseTime).mockReset().mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

  it('reads the locked credentials state through approval, completion and expiry', async () => {
    const { manage, db, connection, approve } = fixture()
    db.userAIAgent.update.mockImplementation(({ data }) => {
      Object.assign(connection, data, { version: 2 })
      return Promise.resolve({ ...connection }) as ReturnType<
        typeof db.userAIAgent.update
      >
    })
    await approve()
    expect(connection.credentialsPending).toBe(true)
    const approved = { ...connection, credentialsPending: false }
    db.userAIAgent.findMany.mockResolvedValue([approved])
    const list = async () =>
      (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
        .body
    expect(await list()).toMatchObject({
      connections: [
        { id: connection.id, status: 'pending', credentialsPending: true }
      ]
    })
    connection.expiresAt = now
    expect(await list()).toMatchObject({
      connections: [
        { id: connection.id, status: 'expired', credentialsPending: true }
      ]
    })
    connection.expiresAt = approved.expiresAt
    connection.credentialsPending = false
    approved.credentialsPending = true
    expect(await list()).toMatchObject({
      connections: [
        { id: connection.id, status: 'active', credentialsPending: false }
      ]
    })
  })

  it('filters revoked rows before cursor and limit while retaining expired rows and owner/environment scoping', async () => {
    const { manage, db, connection } = fixture()
    const rows = Array.from({ length: 320 }, (_, index) => ({
      ...connection,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      userId: index % 11 === 0 ? 'foreign-owner' : evidence.userId,
      environment: index % 13 === 0 ? 'stage' : 'local',
      revokedAt: index % 3 === 0 ? now : null,
      expiresAt: new Date(now.getTime() + (index % 2 ? -1000 : 1000))
    }))
    db.userAIAgent.findMany.mockImplementation((query) => {
      expect(query).toMatchObject({
        where: {
          userId: evidence.userId,
          environment: 'local',
          revokedAt: null
        },
        orderBy: { id: 'asc' },
        take: 101
      })
      const after = (query?.where?.id as { gt?: string } | undefined)?.gt
      const matches = rows
        .filter(
          (row) =>
            row.userId === query?.where?.userId &&
            row.environment === query?.where?.environment &&
            row.revokedAt === query?.where?.revokedAt &&
            (!after || row.id > after)
        )
        .slice(0, query?.take ?? rows.length)
      return Promise.resolve(matches) as ReturnType<
        typeof db.userAIAgent.findMany
      >
    })
    db.userAIAgent.findUniqueOrThrow.mockImplementation(
      (query) =>
        Promise.resolve(
          rows.find((row) => row.id === query.where.id)!
        ) as ReturnType<typeof db.userAIAgent.findUniqueOrThrow>
    )
    const list = async (after?: string) =>
      (
        await manage(
          '/connections',
          'Bearer synthetic-owner',
          undefined,
          after ? { after } : {}
        )
      ).body as {
        connections: Array<{ id: string; status: string }>
        nextCursor: string | null
      }
    const first = await list()
    expect(first.connections).toHaveLength(100)
    expect(first.nextCursor).toBe(first.connections[99].id)
    const second = await list(first.nextCursor!)
    expect(db.userAIAgent.findMany).toHaveBeenLastCalledWith({
      where: {
        userId: evidence.userId,
        environment: 'local',
        revokedAt: null,
        id: { gt: first.nextCursor }
      },
      orderBy: { id: 'asc' },
      take: 101
    })
    const expected = rows.filter(
      (row) =>
        row.userId === evidence.userId &&
        row.environment === 'local' &&
        !row.revokedAt
    )
    expect(
      [...first.connections, ...second.connections].map(({ id, status }) => ({
        id,
        status
      }))
    ).toEqual(
      expected.map((row) => ({
        id: row.id,
        status: row.expiresAt <= now ? 'expired' : 'active'
      }))
    )
    expect(second.nextCursor).toBeNull()
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
    expect(db.userAIAgent.deleteMany).not.toHaveBeenCalled()
  })

  it('rejects a page changed by concurrent revocation before the row lock', async () => {
    const { manage, db, connection } = fixture()
    db.userAIAgent.findMany.mockResolvedValue([{ ...connection }])
    connection.revokedAt = now
    await expect(
      manage('/connections', 'Bearer synthetic-owner', undefined, {})
    ).rejects.toMatchObject({ status: 409 })
  })

  it('retains an unrevoked pending access settlement as pending', async () => {
    const { manage, db, connection } = fixture()
    db.userAIAgent.findMany.mockResolvedValue([connection])
    db.connectionChange.findFirst.mockResolvedValue({
      id: 'change',
      kind: 'access',
      status: 'pending'
    } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    expect(
      (await manage('/connections', 'Bearer synthetic-owner', undefined, {}))
        .body
    ).toMatchObject({ connections: [{ id: connection.id, status: 'pending' }] })
  })

  it('retires the delete endpoint without changing connection authority or history', async () => {
    const { request, db } = fixture()
    await expect(request('delete')).rejects.toMatchObject({ status: 404 })
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
    expect(db.userAIAgent.delete).not.toHaveBeenCalled()
    expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
    expect(db.connectionChange.create).not.toHaveBeenCalled()
  })
})

describe('active edit connection hint', () => {
  beforeEach(() => {
    vi.mocked(databaseTime).mockResolvedValue(now)
  })

  function activeEditFixture() {
    const data = fixture()
    data.connection.mode = 'edit'
    data.connection.credentialsPending = false
    data.connection.expiresAt = new Date(now.getTime() + 60000)
    data.db.userAIAgent.findMany.mockResolvedValue([data.connection])
    data.db.authorizationGate.findMany.mockResolvedValue([])
    const lookup = (body: unknown = {}) =>
      data.manage(
        '/connections/active-edit',
        'Bearer synthetic-owner',
        undefined,
        body
      )
    return { ...data, lookup }
  }

  it('returns only the boolean without management writes, reconciliation or enrichment', async () => {
    const { db, lookup, provider, eligibility, identity } = activeEditFixture()
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: true } })
    expect(db.userAIAgent.findMany).toHaveBeenCalledWith({
      where: {
        userId: evidence.userId,
        firebaseCreatedAt: evidence.createdAt,
        environment: config.AUTH_ENVIRONMENT,
        mode: 'edit',
        revokedAt: null,
        credentialsPending: false,
        expiresAt: { gt: now }
      },
      select: { id: true, journeyIds: true }
    })
    expect(db.authorizationGate.upsert).not.toHaveBeenCalled()
    expect(db.userAIAgent.update).not.toHaveBeenCalled()
    expect(db.connectionChange.update).not.toHaveBeenCalled()
    expect(db.oAuthArtifact.deleteMany).not.toHaveBeenCalled()
    expect(provider.Client.find).not.toHaveBeenCalled()
    expect(eligibility).not.toHaveBeenCalled()
    expect(identity.check).toHaveBeenCalledWith(evidence)
  })

  it('returns false for an empty eligible set, including view-only, expired, revoked and pending-credentials rows filtered by the database', async () => {
    const { db, lookup } = activeEditFixture()
    db.userAIAgent.findMany.mockResolvedValue([])
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: false } })
    expect(db.authorizationGate.findMany).not.toHaveBeenCalled()
  })

  it.each([
    ['view only', { mode: 'view' }],
    ['expired', { expiresAt: new Date(now.getTime() - 1) }],
    ['expiry boundary', { expiresAt: now }],
    ['revoked', { revokedAt: now }],
    ['pending credentials', { credentialsPending: true }],
    ['another account', { userId: 'other-account' }],
    ['another environment', { environment: 'stage' }],
    ['previous account incarnation', { firebaseCreatedAt: 'old-account' }]
  ])('filters %s from the active-edit lookup', async (_name, changes) => {
    const { db, lookup, connection } = activeEditFixture()
    const row = { ...connection, ...changes }
    db.userAIAgent.findMany.mockImplementation((args) => {
      const matches = Object.entries(args?.where ?? {}).every(
        ([key, criterion]) => {
          const value = row[key as keyof typeof row]
          if (
            typeof criterion === 'object' &&
            criterion != null &&
            'gt' in criterion
          )
            return (
              value instanceof Date &&
              criterion.gt instanceof Date &&
              value > criterion.gt
            )
          return value === criterion
        }
      )
      return Promise.resolve(matches ? [row] : []) as ReturnType<
        typeof db.userAIAgent.findMany
      >
    })
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: false } })
  })

  it('does not truncate eligible connections at the old first-page boundary', async () => {
    const { db, lookup, connection } = activeEditFixture()
    const rows = Array.from({ length: 101 }, (_, index) => ({
      ...connection,
      id: 'connection-' + index
    }))
    db.userAIAgent.findMany.mockResolvedValue(rows)
    db.connectionChange.findMany.mockResolvedValue(
      rows.slice(0, 100).map(({ id }) => ({ connectionId: id })) as never
    )
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: true } })
    expect(db.userAIAgent.findMany.mock.calls[0][0]).not.toHaveProperty('take')
  })

  it('excludes pending connection changes', async () => {
    const { db, lookup, connection } = activeEditFixture()
    db.connectionChange.findMany.mockResolvedValue([
      { connectionId: connection.id }
    ] as never)
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: false } })
    expect(db.connectionChange.findMany).toHaveBeenCalledWith({
      where: { connectionId: { in: [connection.id] }, status: 'pending' },
      select: { connectionId: true }
    })
  })

  it.each([
    'account:owner',
    'connection:connection',
    'journey:draft',
    'user-journey:owner:draft',
    'team:team-a',
    'user-team:owner:team-a'
  ])('excludes an edit connection behind closed gate %s', async (id) => {
    const { db, lookup, eligibility } = activeEditFixture()
    db.authorizationGate.findMany.mockResolvedValue([{ id }] as never)
    eligibility.mockResolvedValue([{ id: 'draft', teamId: 'team-a' }])
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: false } })
  })

  it('does not let unrelated closed gates hide an active connection', async () => {
    const { db, lookup, eligibility } = activeEditFixture()
    db.authorizationGate.findMany.mockResolvedValue([
      { id: 'team:another-team' }
    ] as never)
    eligibility.mockResolvedValue([{ id: 'draft', teamId: 'team-a' }])
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: true } })
  })

  it('keeps dynamic connections independent of fixed-journey team gates', async () => {
    const { db, lookup, connection, eligibility } = activeEditFixture()
    connection.journeyIds = []
    db.authorizationGate.findMany.mockResolvedValue([
      { id: 'team:team-a' }
    ] as never)
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: true } })
    expect(eligibility).not.toHaveBeenCalled()
  })

  it('resolves an eligible dynamic connection without enriching legacy fixed connections', async () => {
    const { db, lookup, connection, eligibility } = activeEditFixture()
    db.userAIAgent.findMany.mockResolvedValue([
      connection,
      { ...connection, id: 'dynamic', journeyIds: [] }
    ])
    db.authorizationGate.findMany.mockResolvedValue([
      { id: 'team:team-a' }
    ] as never)
    expect(await lookup()).toEqual({ body: { hasActiveEditConnection: true } })
    expect(eligibility).not.toHaveBeenCalled()
  })

  it('rejects browser-provided identity and invalid authentication', async () => {
    const { lookup, manage, identity } = activeEditFixture()
    await expect(
      lookup({ userId: 'other', environment: 'stage' })
    ).rejects.toThrow()
    await expect(
      manage('/connections/active-edit', '', undefined, {})
    ).rejects.toMatchObject({ status: 401 })
    vi.mocked(identity.authenticate).mockRejectedValueOnce(
      new Error('invalid identity')
    )
    await expect(lookup()).rejects.toThrow('invalid identity')
  })
})
