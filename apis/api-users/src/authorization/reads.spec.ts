import { generateKeyPairSync } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  type ReadRequest,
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
    tool: 'journey_media_start',
    input: {
      journeyId: 'draft',
      idempotencyKey: 'upload',
      kind: 'image_upload'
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
    const authority = createReadAuthority(
      config,
      db,
      { check: vi.fn() } as unknown as Identity,
      provider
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
    return { db, connection, exchange, authority }
  }

  beforeEach(() => {
    vi.mocked(databaseTime).mockResolvedValue(now)
    vi.mocked(captureGates).mockResolvedValue([
      { id: 'operations:admission', generation: 1 }
    ])
    vi.mocked(lockGates).mockReset().mockResolvedValue(undefined)
  })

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
