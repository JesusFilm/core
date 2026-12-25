import { generateKeyPairSync } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  type ReadRequest,
  fingerprint,
  readRequest,
  signEnvelope,
  verifyEnvelope,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { AuthConfig } from './config'
import { type Identity, IdentityIneligible } from './identity'
import { createReadAuthority } from './reads'
import { type Database, captureGates, databaseTime, lockGates } from './store'

vi.mock('./store', async (original) => ({
  ...(await original<typeof import('./store')>()),
  databaseTime: vi.fn(),
  captureGates: vi.fn(),
  lockGates: vi.fn(),
  audit: vi.fn()
}))

const config = {
  AUTH_ISSUER: 'https://auth.example',
  AUTH_ENVIRONMENT: 'local',
  AUTH_AUDIENCE: 'https://mcp.example/mcp',
  AUTH_READ_GATEWAY_AUDIENCE: 'https://gateway.example/mcp/reads',
  AUTH_EXCHANGE_CLIENT_SECRET: 'synthetic-exchange-secret-at-least-32',
  AUTH_READ_OWNER_SECRET: 'synthetic-owner-secret-at-least-32',
  AUTH_JWKS: {
    keys: [
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk'
      })
    ]
  }
} as AuthConfig
const edit = {
  journeyId: 'draft',
  expectedRevision: '1',
  idempotencyKey: 'synthetic-write-key-10794'
}
const requests: ReadRequest[] = [
  {
    tool: 'journey_activity',
    input: {
      journeyId: 'draft',
      action: 'start',
      activityId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: '22222222-2222-4222-8222-222222222222'
    }
  },
  {
    tool: 'journey_edit',
    input: {
      ...edit,
      commands: [
        { type: 'typography_set', blockId: 'text', content: 'Denied change' }
      ]
    }
  },
  {
    tool: 'journey_edit',
    input: {
      ...edit,
      commands: [
        {
          type: 'image_set',
          block: { id: 'image' },
          source: { source: 'library', id: 'ready-image' }
        }
      ]
    }
  },
  {
    tool: 'journey_undo',
    input: { ...edit, entryId: '11111111-1111-4111-8111-111111111111' }
  },
  {
    tool: 'journey_redo',
    input: { ...edit, entryId: '11111111-1111-4111-8111-111111111111' }
  },
  {
    tool: 'journey_media_report_failure',
    input: {
      journeyId: 'draft',
      jobId: 'mcp-11111111-1111-4111-8111-111111111111',
      httpStatus: 415
    }
  },
  {
    tool: 'journey_media_start',
    input: {
      journeyId: 'draft',
      idempotencyKey: 'upload',
      kind: 'image_upload',
      file: {
        name: 'one.png',
        mime: 'image/png',
        size: 100,
        sha256: 'a'.repeat(64)
      }
    }
  },
  {
    tool: 'journey_media_start',
    input: {
      journeyId: 'draft',
      idempotencyKey: 'generation',
      kind: 'image_generation',
      prompt: 'Synthetic fixture'
    }
  }
]

describe('MCP connection credential verification', () => {
  const now = new Date('2026-12-21T00:00:00Z')
  function fixture() {
    const db = mockDeep<Database>()
    const connection = {
      ...dynamicPolicy,
      id: 'connection',
      userId: 'alice',
      clientId: 'client',
      grantId: 'grant',
      mode: 'view',
      journeyIds: [],
      environment: 'local',
      expiresAt: new Date(now.getTime() + 60000),
      revokedAt: null,
      firebaseAuthTime: 123,
      firebaseCreatedAt: 'created'
    }
    const token = {
      grantId: 'grant',
      accountId: 'alice',
      clientId: 'client',
      aud: config.AUTH_AUDIENCE,
      exp: now.getTime() / 1000 + 300,
      scope: 'journeys:read'
    }
    const find = vi.fn().mockResolvedValue(token)
    const identity = mockDeep<Identity>()
    db.userAIAgent.findUnique.mockResolvedValue(connection as never)
    vi.mocked(databaseTime).mockResolvedValue(now)
    const authority = createReadAuthority(config, db, identity, {
      AccessToken: { find }
    } as unknown as OidcProvider)
    const authenticate = (secret = config.AUTH_EXCHANGE_CLIENT_SECRET) =>
      authority('/internal/reads/authenticate', `Bearer ${secret}`, {
        token: 'controlled-access-token'
      })
    return { db, connection, token, find, identity, authenticate }
  }

  it('authenticates a read-only connection without granting journey access or creating an executor', async () => {
    const { db, identity, authenticate } = fixture()
    expect(await authenticate()).toEqual({ active: true })
    expect(identity.check).toHaveBeenCalledExactlyOnceWith({
      userId: 'alice',
      authTime: 123,
      createdAt: 'created'
    })
    expect(db.readExecutor.upsert).not.toHaveBeenCalled()
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('requires the MCP exchange credential before looking up a bearer token', async () => {
    const { find, authenticate } = fixture()
    await expect(authenticate('wrong-secret')).rejects.toThrow('Access denied')
    expect(find).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    { grantId: undefined },
    { exp: undefined },
    { exp: now.getTime() / 1000 },
    { aud: 'https://other.example/mcp' }
  ])(
    'returns only an inactive outcome for an invalid token: %j',
    async (patch) => {
      const { token, find, authenticate } = fixture()
      find.mockResolvedValue(
        patch === undefined ? undefined : { ...token, ...patch }
      )
      expect(await authenticate()).toEqual({ active: false })
    }
  )

  it.each([
    { revokedAt: now },
    { expiresAt: now },
    { userId: 'bob' },
    { clientId: 'other-client' },
    { environment: 'stage' }
  ])(
    'returns only an inactive outcome for an invalid connection: %j',
    async (patch) => {
      const { connection, authenticate } = fixture()
      Object.assign(connection, patch)
      expect(await authenticate()).toEqual({ active: false })
    }
  )

  it('returns inactive for a missing connection or a definitively ineligible identity', async () => {
    const { db, identity, authenticate } = fixture()
    db.userAIAgent.findUnique.mockResolvedValueOnce(null)
    expect(await authenticate()).toEqual({ active: false })
    identity.check.mockRejectedValueOnce(new IdentityIneligible('disabled'))
    expect(await authenticate()).toEqual({ active: false })
  })

  it('propagates verifier failures without declaring the connection invalid', async () => {
    const { db, find, identity, authenticate } = fixture()
    find.mockRejectedValueOnce(new Error('provider unavailable'))
    await expect(authenticate()).rejects.toThrow('provider unavailable')
    db.userAIAgent.findUnique.mockRejectedValueOnce(
      new Error('database unavailable')
    )
    await expect(authenticate()).rejects.toThrow('database unavailable')
    identity.check.mockRejectedValueOnce(new Error('identity unavailable'))
    await expect(authenticate()).rejects.toThrow('identity unavailable')
  })
})

describe('current connection activity eligibility', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  function fixture() {
    const db = mockDeep<Database>()
    const connection = {
      id: 'connection',
      userId: 'alice',
      clientId: 'client',
      version: 1,
      ...dynamicPolicy,
      mode: 'edit',
      environment: 'local',
      revokedAt: null,
      firebaseAuthTime: 123,
      firebaseCreatedAt: 'created',
      expiresAt: new Date(now.getTime() + 60000)
    }
    db.userAIAgent.findUnique.mockResolvedValue(connection as never)
    db.userAIAgent.findUniqueOrThrow.mockResolvedValue(connection as never)
    db.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: Database) => Promise<unknown>)(db)
    )
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(captureGates).mockResolvedValue([])
    vi.mocked(lockGates).mockResolvedValue(undefined)
    const identity = {
      check: vi.fn().mockResolvedValue(undefined)
    } as unknown as Identity
    const authority = createReadAuthority(
      config,
      db,
      identity,
      {} as OidcProvider
    )
    const check = (secret = config.AUTH_READ_OWNER_SECRET) =>
      authority('/internal/reads/activity', `Bearer ${secret}`, {
        journeyId: 'journey',
        teamId: 'team',
        connections: [
          {
            connectionId: 'connection',
            actorId: 'alice',
            clientId: 'client',
            grantVersion: 1
          }
        ]
      })
    return { check, connection, identity }
  }

  it('uses owner authentication and current identity and grant checks, returning no actor details', async () => {
    const { check, identity } = fixture()
    await expect(check('wrong-secret')).rejects.toThrow('Access denied')
    expect(await check()).toEqual({ connectionIds: ['connection'] })
    expect(identity.check).toHaveBeenCalledWith({
      userId: 'alice',
      authTime: 123,
      createdAt: 'created'
    })
  })

  it.each([
    { mode: 'view' },
    { revokedAt: now },
    { expiresAt: now },
    { version: 2 },
    { userId: 'bob' },
    { clientId: 'other' },
    { policy: 'fixed-journeys' },
    { environment: 'stage' }
  ])('excludes an ineligible connection: %j', async (patch) => {
    const { check, connection } = fixture()
    Object.assign(connection, patch)
    expect(await check()).toEqual({ connectionIds: [] })
  })

  it('excludes disabled or revoked identities and connections whose gates closed', async () => {
    const { check, identity } = fixture()
    vi.mocked(identity.check).mockRejectedValueOnce(
      new IdentityIneligible('disabled')
    )
    expect(await check()).toEqual({ connectionIds: [] })
    vi.mocked(lockGates).mockRejectedValueOnce(
      new Error('dependency unavailable')
    )
    await expect(check()).rejects.toThrow('dependency unavailable')
  })
})

describe('approved scope at restricted exchange', () => {
  it.each(requests)(
    'denies unapproved capability before effects: $tool',
    async (request) => {
      const db = mockDeep<Database>()
      const find = vi.fn().mockResolvedValue({
        grantId: 'grant',
        exp: 1796112300,
        aud: config.AUTH_AUDIENCE,
        scope: 'journeys:read'
      })
      const provider = { AccessToken: { find } } as unknown as OidcProvider
      const exchange = createReadAuthority(config, db, {} as Identity, provider)
      await expect(
        exchange(
          '/internal/reads/exchange',
          `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`,
          {
            token: 'synthetic-read-token',
            executorId: '11111111-1111-4111-8111-111111111111',
            request
          }
        )
      ).rejects.toThrow('Access denied')
      expect(find).toHaveBeenCalledWith('synthetic-read-token')
      expect(db.userAIAgent.findUniqueOrThrow).not.toHaveBeenCalled()
      expect(db.readExecutor.upsert).not.toHaveBeenCalled()
      expect(db.$transaction).not.toHaveBeenCalled()
    }
  )

  it.each(['https://other.example/mcp', config.AUTH_ISSUER])(
    'rejects a token with the wrong audience: %s',
    async (aud) => {
      const db = mockDeep<Database>()
      const provider = {
        AccessToken: {
          find: vi.fn().mockResolvedValue({
            grantId: 'grant',
            exp: 1796112300,
            aud,
            scope: 'journeys:read journeys:edit'
          })
        }
      } as unknown as OidcProvider
      const exchange = createReadAuthority(config, db, {} as Identity, provider)
      await expect(
        exchange(
          '/internal/reads/exchange',
          `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`,
          {
            token: 'synthetic-token',
            executorId: '11111111-1111-4111-8111-111111111111',
            request: requests[0]
          }
        )
      ).rejects.toThrow('Access denied')
      expect(db.$transaction).not.toHaveBeenCalled()
    }
  )
})

describe('versioned dynamic exchange', () => {
  const now = new Date()
  function fixture(mode = 'view') {
    const db = mockDeep<Database>()
    const connection = {
      ...dynamicPolicy,
      id: 'connection',
      userId: 'alice',
      clientId: 'client',
      grantId: 'grant',
      environment: 'local',
      mode,
      journeyIds: [],
      version: 1,
      expiresAt: new Date(now.getTime() + 86400000),
      revokedAt: null,
      historyGeneration: 0
    } as unknown as Awaited<
      ReturnType<Database['userAIAgent']['findUniqueOrThrow']>
    >
    db.userAIAgent.findUniqueOrThrow.mockResolvedValue(connection)
    db.readExecutor.findUniqueOrThrow.mockResolvedValue({
      executor: 'mcp',
      fencedAt: null
    } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    db.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: Database) => Promise<unknown>)(db)
    )
    const provider = {
      AccessToken: {
        find: vi.fn().mockResolvedValue({
          grantId: 'grant',
          accountId: 'alice',
          clientId: 'client',
          exp: now.getTime() / 1000 + 300,
          aud: config.AUTH_AUDIENCE,
          scope: 'journeys:read journeys:edit'
        })
      }
    } as unknown as OidcProvider
    const identity = {
      check: vi.fn().mockResolvedValue({
        key: 'alice',
        firstName: 'Private Alice',
        email: 'private-alice@synthetic.example'
      })
    }
    const log = vi.fn()
    const authority = createReadAuthority(
      config,
      db,
      identity as unknown as Identity,
      provider,
      { info: log }
    )
    const exchange = (request: unknown) =>
      authority(
        '/internal/reads/exchange',
        `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`,
        {
          token: 'synthetic-token',
          executorId: '11111111-1111-4111-8111-111111111111',
          request
        }
      )
    return { db, connection, exchange, authority, identity, log }
  }

  beforeEach(() => {
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(captureGates).mockResolvedValue([
      { id: 'operations:admission', generation: 1 }
    ])
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

  it('returns verified targeting only beside the private credential', async () => {
    const { exchange, identity, log } = fixture('edit')
    const result = (await exchange({
      tool: 'journeys_list',
      input: { limit: 20 }
    })) as { credential: string; targeting: unknown }
    expect(result.targeting).toEqual({
      key: 'alice',
      firstName: 'Private Alice',
      email: 'private-alice@synthetic.example'
    })
    expect(identity.check).toHaveBeenCalledOnce()
    const claims = verifyEnvelope(result.credential, config.AUTH_JWKS.keys[0], {
      issuer: config.AUTH_ISSUER,
      audience: config.AUTH_READ_GATEWAY_AUDIENCE!,
      environment: 'local',
      purpose: 'gateway-dynamic-read-v1'
    })
    expect(claims.subject).toBe('alice')
    expect(JSON.stringify(claims)).not.toMatch(
      /Private Alice|private-alice|targeting|firstName|email/
    )
    expect(log).toHaveBeenCalledWith({
      event: 'mcp_identity_lookup',
      requestId: claims.requestId,
      timestamp: expect.any(String),
      operation: 'journeys_list',
      outcome: 'verified',
      durationMs: expect.any(Number)
    })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /alice|Private Alice|synthetic-token|private-alice|firstName|email/
    )
  })

  it.each(['disabled', 'unavailable', 'mismatched'])(
    'never issues a credential for %s identity',
    async (failure) => {
      const { exchange, identity, log, db } = fixture('edit')
      if (failure === 'disabled')
        identity.check.mockRejectedValueOnce(
          new IdentityIneligible('private disabled identity')
        )
      else if (failure === 'unavailable')
        identity.check.mockRejectedValueOnce(
          new Error('private dependency error')
        )
      else identity.check.mockResolvedValueOnce({ key: 'bob' })
      await expect(
        exchange({ tool: 'journeys_list', input: { limit: 20 } })
      ).rejects.toThrow()
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: failure === 'unavailable' ? 'unavailable' : 'ineligible'
        })
      )
      expect(db.$transaction).not.toHaveBeenCalled()
      expect(JSON.stringify(log.mock.calls)).not.toMatch(
        /private|alice|bob|synthetic-token/
      )
    }
  )

  it('supports an older identity adapter without inventing targeting', async () => {
    const { exchange, identity, log } = fixture('edit')
    identity.check.mockResolvedValueOnce(undefined)
    const result = await exchange({
      tool: 'journeys_list',
      input: { limit: 20 }
    })
    expect(result).toEqual({ credential: expect.any(String) })
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'targeting_absent' })
    )
  })

  it.each(['userId', 'clientId'] as const)(
    'rejects a changed %s before issuing subject-bound targeting',
    async (field) => {
      const { exchange, connection, db } = fixture('edit')
      db.userAIAgent.findUniqueOrThrow
        .mockResolvedValueOnce(connection)
        .mockResolvedValueOnce({ ...connection, [field]: 'different' })
      await expect(
        exchange({ tool: 'journeys_list', input: { limit: 20 } })
      ).rejects.toThrow('Access denied')
    }
  )

  it.each(['view', 'edit'])(
    'issues bounded read authority for %s without copying a grant list',
    async (mode) => {
      const { exchange } = fixture(mode)
      for (const request of [
        { tool: 'journeys_list', input: { limit: 50 } },
        {
          tool: 'journey_read',
          input: { journeyId: 'newly-enabled', view: 'outline' }
        }
      ]) {
        const result = (await exchange(request)) as { credential: string }
        const claims = verifyReadCredential(result.credential, {
          issuer: config.AUTH_ISSUER,
          audience: config.AUTH_READ_GATEWAY_AUDIENCE!,
          environment: 'local',
          publicKey: config.AUTH_JWKS.keys[0]
        })
        expect(claims).toMatchObject({
          ...dynamicPolicy,
          mode,
          scope: 'journeys:read'
        })
        expect(claims.journeyIds).toEqual(
          request.tool === 'journeys_list' ? [] : ['newly-enabled']
        )
      }
    }
  )

  it.each([
    ...requests,
    {
      tool: 'journey_history',
      input: { journeyId: 'draft' }
    },
    {
      tool: 'journey_operation_get',
      input: { journeyId: 'draft', idempotencyKey: edit.idempotencyKey }
    }
  ])('issues bounded edit-policy authority for $tool', async (request) => {
    const { exchange } = fixture('edit')
    const result = (await exchange(request)) as { credential: string }
    expect(
      verifyReadCredential(result.credential, {
        issuer: config.AUTH_ISSUER,
        audience: config.AUTH_READ_GATEWAY_AUDIENCE!,
        environment: 'local',
        publicKey: config.AUTH_JWKS.keys[0]
      })
    ).toMatchObject({ ...dynamicPolicy, mode: 'edit', journeyIds: ['draft'] })
  })

  it.each(['legacy', 'unknown'])(
    'fails closed on %s policy without upgrading stored authority',
    async (kind) => {
      const { exchange, connection, db } = fixture()
      if (kind === 'legacy') connection.policy = 'fixed-journeys'
      else connection.policyVersion = 2
      await expect(
        exchange({ tool: 'journeys_list', input: {} })
      ).rejects.toThrow('Access denied')
      expect(db.userAIAgent.update).not.toHaveBeenCalled()
    }
  )

  it.each(['mode', 'revoked', 'expired', 'version', 'generation'])(
    'rejects final acceptance after %s changes during the gate lock wait',
    async (change) => {
      const { exchange, authority, connection, db } = fixture('edit')
      const { credential } = (await exchange(requests[0])) as {
        credential: string
      }
      const claims = verifyReadCredential(credential, {
        issuer: config.AUTH_ISSUER,
        audience: config.AUTH_READ_GATEWAY_AUDIENCE!,
        environment: 'local',
        publicKey: config.AUTH_JWKS.keys[0]
      })
      const permitId = '22222222-2222-4222-8222-222222222222'
      db.readPermit.findUniqueOrThrow.mockResolvedValue({
        id: permitId,
        connectionId: connection.id,
        requestId: claims.requestId,
        requestHash: claims.requestHash,
        grantVersion: claims.grantVersion,
        executorId: claims.executorId,
        executor: 'mcp',
        gates: [{ id: 'operations:admission', generation: 1 }]
      } as never) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      vi.mocked(lockGates).mockImplementationOnce(async () => {
        if (change === 'mode') connection.mode = 'view'
        if (change === 'revoked') connection.revokedAt = now
        if (change === 'expired')
          vi.mocked(databaseTime).mockResolvedValue(
            new Date(connection.expiresAt.getTime() + 1)
          )
        if (change === 'version') connection.version++
        if (change === 'generation') throw new Error('Generation changed')
      })
      await expect(
        authority(
          '/internal/reads/accept',
          `Bearer ${config.AUTH_READ_OWNER_SECRET}`,
          { credential, permitId }
        )
      ).rejects.toThrow()
      expect(db.readPermit.updateMany).not.toHaveBeenCalled()
    }
  )

  it.each([
    requests[0],
    requests[2],
    requests[3],
    { tool: 'journey_history', input: { journeyId: 'draft' } },
    {
      tool: 'journey_operation_get',
      input: { journeyId: 'draft', idempotencyKey: edit.idempotencyKey }
    }
  ])('denies View only $tool before preparing an executor', async (request) => {
    const { exchange, db } = fixture('view')
    await expect(exchange(request)).rejects.toThrow('Access denied')
    expect(db.readExecutor.upsert).not.toHaveBeenCalled()
  })
})

describe('ordinary Media file upload authority', () => {
  function fixture(report = false) {
    const now = new Date()
    const db = mockDeep<Database>()
    const identity = { check: vi.fn().mockResolvedValue(undefined) }
    const mediaConfig = {
      ...config,
      AUTH_READ_MEDIA_SECRET: 'controlled-media-read-secret-32-characters'
    }
    const connection = {
      id: 'connection',
      userId: 'alice',
      clientId: 'client',
      ...dynamicPolicy,
      mode: 'edit',
      environment: 'local',
      version: 1,
      expiresAt: new Date(now.getTime() + 60000),
      revokedAt: null,
      firebaseAuthTime: 123,
      firebaseCreatedAt: 'created'
    }
    const request = readRequest.parse(
      report
        ? {
            tool: 'journey_media_report_failure',
            input: {
              journeyId: 'journey',
              jobId: 'mcp-11111111-1111-4111-8111-111111111111',
              httpStatus: 415
            }
          }
        : {
            tool: 'journey_media_start' as const,
            input: {
              journeyId: 'journey',
              kind: 'image_upload' as const,
              idempotencyKey: 'file',
              file: {
                name: 'one.png',
                mime: 'image/png' as const,
                size: 100,
                sha256: 'a'.repeat(64)
              }
            }
          }
    )
    const permit = {
      id: '22222222-2222-4222-8222-222222222222',
      status: 'prepared',
      connectionId: 'connection',
      requestId: '33333333-3333-4333-8333-333333333333',
      grantVersion: 1,
      requestHash: fingerprint(request),
      executor: 'journeys',
      executorId: '44444444-4444-4444-8444-444444444444',
      journeyIds: ['journey'],
      gates: [
        { id: 'operations:admission', generation: 1 },
        { id: 'journey:journey', generation: 1 }
      ]
    }
    const claims = {
      issuer: config.AUTH_ISSUER,
      audience: config.AUTH_READ_GATEWAY_AUDIENCE!,
      environment: 'local',
      purpose: 'gateway-dynamic-read-v1',
      ...dynamicPolicy,
      subject: 'alice',
      clientId: 'client',
      connectionId: 'connection',
      grantVersion: 1,
      journeyIds: ['journey'],
      mode: 'edit',
      scope: 'journeys:edit',
      requestId: permit.requestId,
      requestHash: permit.requestHash,
      executorId: '11111111-1111-4111-8111-111111111111',
      expiresAt: now.getTime() + 60000,
      consentExpiresAt: now.getTime() + 60000,
      consentHistoryGeneration: 0
    }
    db.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: Database) => Promise<unknown>)(db)
    )
    db.userAIAgent.findUniqueOrThrow.mockResolvedValue(connection as never)
    db.readPermit.findUniqueOrThrow.mockResolvedValue(permit as never)
    db.readExecutor.findUniqueOrThrow.mockImplementation(
      ({ where }) =>
        Promise.resolve({
          executor: where.id === claims.executorId ? 'mcp' : 'journeys',
          fencedAt: null
        }) as never
    )
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
    const authority = createReadAuthority(
      mediaConfig,
      db,
      identity as unknown as Identity,
      {} as OidcProvider
    )
    const invoke = (
      input: ReadRequest = request,
      secret = mediaConfig.AUTH_READ_MEDIA_SECRET
    ) =>
      authority('/internal/reads/media-upload-check', `Bearer ${secret}`, {
        credential: signEnvelope(claims, config.AUTH_JWKS.keys[0]),
        permitId: permit.id,
        request: input
      })
    return { invoke, db, identity, connection, claims, permit }
  }

  it.each([false, true])(
    'checks the current person, connection and permit for an upload or failure report, report=%s',
    async (report) => {
      const f = fixture(report)
      expect(await f.invoke()).toEqual({ allowed: true })
      expect(f.identity.check).toHaveBeenCalledWith({
        userId: 'alice',
        authTime: 123,
        createdAt: 'created'
      })
      expect(lockGates).toHaveBeenCalledWith(f.db, f.permit.gates)
    }
  )

  it.each([
    'view',
    'revoked',
    'expired',
    'version',
    'person',
    'journey',
    'fenced',
    'request',
    'gate',
    'secret'
  ] as const)(
    'denies %s before Media effects for allocation and reporting',
    async (denial) => {
      for (const report of [false, true]) {
        const f = fixture(report)
        if (denial === 'view') f.connection.mode = 'view'
        if (denial === 'revoked') f.connection.revokedAt = new Date() as never
        if (denial === 'expired') f.connection.expiresAt = new Date(0)
        if (denial === 'version') f.connection.version = 2
        if (denial === 'person')
          f.identity.check.mockRejectedValue(new IdentityIneligible('Disabled'))
        if (denial === 'journey') f.permit.journeyIds = ['other']
        if (denial === 'fenced')
          f.db.readExecutor.findUniqueOrThrow.mockResolvedValue({
            executor: 'mcp',
            fencedAt: new Date()
          } as never)
        if (denial === 'request') f.claims.requestHash = '0'.repeat(64)
        if (denial === 'gate')
          vi.mocked(lockGates).mockRejectedValue(
            new Error('Authorization changed')
          )
        await expect(
          f.invoke(undefined, denial === 'secret' ? 'wrong' : undefined)
        ).rejects.toThrow()
      }
    }
  )

  it('does not extend the upload check to generic content or media selection requests', async () => {
    const f = fixture()
    await expect(
      f.invoke({
        tool: 'journey_read',
        input: { journeyId: 'journey', view: 'outline' }
      })
    ).rejects.toThrow()
  })
})
