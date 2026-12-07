import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import { createConnectionCompletion } from './completion'
import type { AuthConfig } from './config'
import type { Identity } from './identity'
import { type Database, databaseTime } from './store'

vi.mock('./store', async (original) => ({
  ...(await original<typeof import('./store')>()),
  databaseTime: vi.fn(),
  captureGates: vi.fn().mockResolvedValue([]),
  lockGates: vi.fn()
}))
const now = new Date('2026-12-07T12:00:00Z')
function fixture() {
  const db = mockDeep<Database>()
  db.$transaction.mockImplementation(async (callback) =>
    (callback as (tx: Database) => Promise<unknown>)(db)
  )
  vi.mocked(databaseTime).mockResolvedValue(now)
  const connection = {
    id: 'connection',
    grantId: 'grant',
    userId: 'alice',
    clientId: 'client',
    version: 1,
    environment: 'local',
    revokedAt: null,
    expiresAt: new Date('2026-12-14T12:00:00Z'),
    firebaseCreatedAt: 'created',
    firebaseAuthTime: 1
  }
  db.userAIAgent.findUnique.mockResolvedValue(connection as never)
  const find = vi.fn().mockResolvedValue({
    accountId: 'alice',
    clientId: 'client',
    grantId: 'grant',
    aud: 'https://mcp.example/mcp',
    scope: 'journeys:read',
    exp: now.getTime() / 1000 + 300
  })
  const provider = { AccessToken: { find } } as unknown as OidcProvider
  const identity = {
    check: vi.fn().mockResolvedValue(undefined)
  } as unknown as Identity
  const service = createConnectionCompletion(
    {
      AUTH_AUDIENCE: 'https://mcp.example/mcp',
      AUTH_ADMIN_ORIGIN: 'https://admin.example',
      AUTH_ENVIRONMENT: 'local'
    } as AuthConfig,
    db,
    identity,
    provider
  )
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          contractVersion: '1',
          journeys: [],
          nextCursor: null
        }
      }
    })
  )
  vi.stubGlobal('fetch', fetchMock)
  return { db, connection, find, identity, service, fetchMock }
}

describe('verified connection completion', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('records completion only after an authenticated successful MCP read and returns a clean configured Admin destination', async () => {
    const { service, db, fetchMock } = fixture()
    expect(await service.verify('Bearer exchanged-token')).toEqual({
      destination: 'https://admin.example/agents'
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://mcp.example/mcp',
      expect.objectContaining({
        redirect: 'error',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'journeys_list',
            arguments: { limit: 1 },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
              'io.modelcontextprotocol/clientInfo': {
                name: 'nextsteps-connection-verifier',
                version: '1'
              }
            }
          }
        })
      })
    )
    expect(db.oAuthArtifact.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          model: 'AgentCompletion',
          grantId: 'grant',
          payload: expect.objectContaining({
            userId: 'alice',
            connectionId: 'connection'
          })
        }),
        update: {}
      })
    )
  })

  it.each([
    'invalid-token',
    'expired-token',
    'wrong-account',
    'read-denied',
    'read-failed',
    'revoked'
  ])('does not record completion or return success for %s', async (failure) => {
    const f = fixture()
    if (failure === 'invalid-token') f.find.mockResolvedValue(undefined)
    if (failure === 'expired-token')
      f.find.mockResolvedValue({ exp: now.getTime() / 1000 - 1 })
    if (failure === 'wrong-account') f.connection.userId = 'bob'
    if (failure === 'revoked') Object.assign(f.connection, { revokedAt: now })
    if (failure === 'read-denied')
      f.fetchMock.mockResolvedValue(
        Response.json({
          result: {
            isError: true,
            structuredContent: { code: 'ACCESS_DENIED_OR_NOT_FOUND' }
          }
        })
      )
    if (failure === 'read-failed')
      f.fetchMock.mockRejectedValue(new Error('unavailable'))
    await expect(f.service.verify('Bearer exchanged-token')).rejects.toThrow()
    expect(f.db.oAuthArtifact.upsert).not.toHaveBeenCalled()
  })

  it('keeps a receipt pending until the loaded connection is explicitly acknowledged', async () => {
    const f = fixture()
    f.db.oAuthArtifact.findMany.mockResolvedValue([
      {
        id: 'receipt',
        grantId: 'grant',
        payload: {
          userId: 'alice',
          createdAt: 'created',
          connectionId: 'connection',
          clientId: 'client',
          version: 1,
          verifiedAt: now.getTime()
        }
      }
    ] as never)
    expect(
      await f.service.receipts({
        userId: 'alice',
        authTime: 1,
        createdAt: 'created'
      })
    ).toEqual(['connection'])
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })

  it('atomically consumes a fresh receipt for the matching account, grant and connection once', async () => {
    const f = fixture()
    const record = {
      id: 'receipt',
      payload: {
        userId: 'alice',
        createdAt: 'created',
        connectionId: 'connection',
        clientId: 'client',
        version: 1,
        verifiedAt: now.getTime()
      },
      grantId: 'grant'
    }
    f.db.oAuthArtifact.findMany.mockResolvedValue([record] as never)
    f.db.oAuthArtifact.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 })
    const evidence = { userId: 'alice', authTime: 1, createdAt: 'created' }
    expect(await f.service.receipts(evidence, ['connection'])).toEqual([
      'connection'
    ])
    expect(await f.service.receipts(evidence, ['connection'])).toEqual([])
  })

  it.each([
    'wrong-account',
    'stale',
    'new-grant',
    'new-version',
    'recreated-account'
  ])('ignores a %s receipt', async (failure) => {
    const f = fixture()
    const payload = {
      userId: 'alice',
      createdAt: 'created',
      connectionId: 'connection',
      clientId: 'client',
      version: 1,
      verifiedAt: now.getTime()
    }
    if (failure === 'wrong-account') payload.userId = 'bob'
    if (failure === 'stale') payload.verifiedAt -= 600001
    if (failure === 'new-grant') f.connection.grantId = 'replacement'
    if (failure === 'new-version') f.connection.version = 2
    if (failure === 'recreated-account') payload.createdAt = 'old'
    f.db.oAuthArtifact.findMany.mockResolvedValue([
      { id: 'receipt', grantId: 'grant', payload }
    ] as never)
    expect(
      await f.service.receipts({
        userId: 'alice',
        authTime: 1,
        createdAt: 'created'
      })
    ).toEqual([])
    expect(f.db.oAuthArtifact.updateMany).not.toHaveBeenCalled()
  })
})
