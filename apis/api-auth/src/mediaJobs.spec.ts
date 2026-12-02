import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import type { AuthConfig } from './config'
import type { Identity } from './identity'
import { createMediaJobAuthority } from './mediaJobs'
import {
  type Database,
  audit,
  captureGates,
  databaseTime,
  lockGates,
  AuthorizationChanged
} from './store'

vi.mock('./store', async (original) => ({
  ...(await original<typeof import('./store')>()),
  audit: vi.fn(),
  captureGates: vi.fn(),
  databaseTime: vi.fn(),
  lockGates: vi.fn()
}))
vi.mock('./withdrawal', () => ({ reconcileConnectionChanges: vi.fn() }))

function fixture() {
  const db = mockDeep<Database>()
  const identity = mockDeep<Identity>()
  const now = new Date('2026-12-02T00:00:00Z')
  const connection = {
    ...dynamicPolicy,
    id: 'connection',
    userId: 'alice',
    clientId: 'client',
    version: 3,
    journeyIds: [],
    mode: 'edit',
    revokedAt: null as Date | null,
    expiresAt: new Date(now.getTime() + 100000),
    environment: 'local',
    firebaseAuthTime: 1,
    firebaseCreatedAt: 'original'
  }
  db.agentConnection.findUniqueOrThrow.mockImplementation(
    () => Promise.resolve(connection) as never
  )
  db.$transaction.mockImplementation(
    (callback) =>
      (typeof callback === 'function'
        ? callback(db)
        : Promise.all(callback)) as never
  )
  db.readPermit.create.mockResolvedValue({ id: randomUUID() } as never)
  db.readPermit.updateMany.mockResolvedValue({ count: 1 })
  vi.mocked(databaseTime).mockResolvedValue(now)
  vi.mocked(captureGates).mockImplementation(async (_db, ids) =>
    ids.map((id) => ({ id, generation: 4 }))
  )
  vi.mocked(lockGates).mockResolvedValue(undefined)
  const config = {
    AUTH_READ_MEDIA_SECRET: 'synthetic-media-secret-at-least-32',
    AUTH_ENVIRONMENT: 'local'
  } as AuthConfig
  const authority = createMediaJobAuthority(config, db, identity)
  const call = (action: string, body: unknown) =>
    authority(
      `/internal/reads/media-jobs/${action}`,
      `Bearer ${config.AUTH_READ_MEDIA_SECRET}`,
      body
    )
  const input = {
    connectionId: 'connection',
    userId: 'alice',
    journeyId: 'journey',
    teamId: 'team',
    executorId: randomUUID(),
    action: 'dispatch',
    requestHash: 'a'.repeat(64)
  }
  const permitId = randomUUID()
  db.readPermit.findUniqueOrThrow.mockResolvedValue({
    id: permitId,
    connectionId: 'connection',
    executor: 'media',
    stage: 'media_dispatch',
    grantVersion: 3,
    journeyIds: ['journey'],
    gates: [
      { id: 'journey:journey', generation: 4 },
      { id: 'operations:admission', generation: 4 },
      { id: 'operations:effects', generation: 4 }
    ]
  } as never)
  return { db, identity, connection, input, call, permitId }
}

describe('dynamic media authority', () => {
  beforeEach(() => vi.clearAllMocks())

  it('captures current journey, team, account, connection and effect gates without a fixed journey grant', async () => {
    const f = fixture()
    await expect(f.call('prepare', f.input)).resolves.toMatchObject({
      grantVersion: 3,
      clientId: 'client'
    })
    expect(captureGates).toHaveBeenCalledWith(
      f.db,
      expect.arrayContaining([
        'journey:journey',
        'team:team',
        'account:alice',
        'connection:connection',
        'user-journey:alice:journey',
        'user-team:alice:team',
        'operations:admission',
        'operations:effects'
      ])
    )
    await expect(f.call('accept', { permitId: f.permitId })).resolves.toEqual({
      accepted: true
    })
    expect(f.identity.check).toHaveBeenCalledWith({
      userId: 'alice',
      authTime: 1,
      createdAt: 'original'
    })
  })

  it.each(['view', 'revoked', 'expired', 'legacy', 'unknown-policy'])(
    'denies %s at both allocation preparation and protected acceptance',
    async (kind) => {
      const f = fixture()
      if (kind === 'view') f.connection.mode = 'view'
      if (kind === 'revoked') f.connection.revokedAt = new Date()
      if (kind === 'expired') f.connection.expiresAt = new Date(0)
      if (kind === 'legacy')
        Object.assign(f.connection, { policy: 'fixed-journeys' })
      if (kind === 'unknown-policy')
        Object.assign(f.connection, { policyVersion: 2 })
      await expect(f.call('prepare', f.input)).rejects.toThrow('Access denied')
      await expect(f.call('accept', { permitId: f.permitId })).rejects.toThrow(
        'Access denied'
      )
      expect(f.db.readPermit.create).not.toHaveBeenCalled()
      expect(f.db.readPermit.updateMany).not.toHaveBeenCalled()
      expect(audit).toHaveBeenCalledWith(
        f.db,
        'media_dispatch',
        'denied',
        expect.objectContaining({ journeyIds: ['journey'] })
      )
    }
  )

  it('rejects restored permissions with a changed generation and a stale connection version', async () => {
    const f = fixture()
    vi.mocked(lockGates).mockRejectedValueOnce(
      new AuthorizationChanged('changed')
    )
    await expect(f.call('accept', { permitId: f.permitId })).rejects.toThrow(
      'Access denied'
    )
    f.connection.version++
    await expect(f.call('accept', { permitId: f.permitId })).rejects.toThrow(
      'Access denied'
    )
    expect(f.db.readPermit.updateMany).not.toHaveBeenCalled()
  })

  it('allows only owning settlement after revocation, without reopening protected output', async () => {
    const f = fixture()
    f.connection.revokedAt = new Date()
    await expect(f.call('accept', { permitId: f.permitId })).rejects.toThrow()
    await expect(f.call('settle', { permitId: f.permitId })).resolves.toEqual({
      settled: true
    })
    expect(f.db.readPermit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'settled' })
      })
    )
  })
})
