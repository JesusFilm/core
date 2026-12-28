import {
  type McpMediaAllocation,
  transactionScopedMediaClient
} from '@core/prisma/media/client'
import { mediaStartInput } from '@core/yoga/mcp/mediaJobContract'
import { postJson } from '@core/yoga/mcp/readContract'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import { reserveMediaAllocation } from './mcpMediaAllocation'
import { createMediaMutationGuard } from './mcpMediaMutations'
import {
  retainUndispatchedUpload,
  retainUploadObservation
} from './mcpMediaUploadEvidence'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))

function fixture() {
  const allocations = mockMediaAllocations(prismaMock)
  const legacy = mockLegacyUploads(prismaMock)
  const allocation: McpMediaAllocation = {
    connectionId: 'connection',
    key: 'file',
    userId: 'alice',
    journeyId: 'journey',
    kind: 'image_upload',
    resourceId: 'original-image',
    payloadHash: 'hash',
    uploadProviderId: 'original-image',
    uploadAssetId: null,
    uploadTerminal: null,
    uploadObservedAt: null,
    uploadNextObservationAt: null
  }
  allocations.set(JSON.stringify(['connection', 'file']), allocation)
  const source = {
    id: allocation.resourceId,
    kind: allocation.kind,
    userId: allocation.userId,
    teamId: 'team',
    mcpUpload: {
      connectionId: allocation.connectionId,
      journeyId: allocation.journeyId,
      payloadHash: allocation.payloadHash
    },
    uploadProviderId: allocation.uploadProviderId
  }
  return { allocations, legacy, allocation, source }
}

describe('durable upload evidence', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    { legacy: false, failure: 'write' },
    { legacy: true, failure: 'write' },
    { legacy: false, failure: 'cleanup' },
    { legacy: true, failure: 'cleanup' },
    { legacy: false, failure: 'commit' },
    { legacy: true, failure: 'commit' }
  ])(
    'recovers confirmed deletion after a $failure rollback, legacy: $legacy',
    async ({ legacy, failure }) => {
      const f = fixture()
      f.allocation.kind = 'video_upload'
      f.allocation.uploadProviderId = 'original-upload'
      f.allocation.uploadAssetId = 'original-asset'
      if (legacy) f.allocations.clear()
      f.allocations.set('other', {
        ...f.allocation,
        connectionId: 'other',
        resourceId: 'other-video'
      })
      const source = {
        ...f.source,
        kind: 'video_upload',
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset'
      }
      const scoped = transactionScopedMediaClient(prismaMock)
      let status = 'external'
      let failed = false
      prismaMock.mcpMediaMutation.findFirst.mockResolvedValue(null)
      prismaMock.mcpMediaMutation.create.mockResolvedValue({
        id: 'receipt'
      } as never)
      prismaMock.mcpMediaMutation.findUniqueOrThrow.mockImplementation(
        () => Promise.resolve({ id: 'receipt', status }) as never
      )
      prismaMock.mcpMediaMutation.update.mockImplementation(({ data }) => {
        if (typeof data.status === 'string') status = data.status
        return Promise.resolve({ id: 'receipt', status }) as never
      })
      vi.mocked(postJson).mockImplementation(async (url) => ({
        status: url.endsWith('/begin') ? 'ready' : 'complete'
      }))
      const originalQuery = prismaMock.$queryRaw.getMockImplementation()!
      const query = vi.fn((sql: TemplateStringsArray, ...values: unknown[]) => {
        if (sql.join('').includes('active_file_uploads'))
          return Promise.resolve([
            {
              count: [...f.allocations.values(), ...f.legacy.values()].filter(
                (row) => row.userId === values[0] && !row.uploadTerminal
              ).length
            }
          ]) as never
        return originalQuery(sql, ...values)
      })
      prismaMock.$transaction.mockImplementation(async (operation) => {
        const allocations = structuredClone([...f.allocations])
        const legacyUploads = structuredClone([...f.legacy])
        const priorStatus = status
        let owner = false
        let sourceTransaction = false
        const tx = new Proxy(prismaMock, {
          get(target, property) {
            if (property !== '$queryRaw') return Reflect.get(target, property)
            return async (sql: TemplateStringsArray, ...values: unknown[]) => {
              if (sql.join('').includes('pg_try_advisory_xact_lock')) {
                owner = true
                return [{ acquired: true }]
              }
              if (sql.join('').includes('McpMediaMutation'))
                sourceTransaction = true
              return query(sql, ...values)
            }
          }
        })
        try {
          const value = await (typeof operation === 'function'
            ? operation(tx)
            : Promise.all(operation))
          if (
            sourceTransaction &&
            status === 'committed' &&
            failure === 'commit' &&
            !failed
          ) {
            failed = true
            throw new Error('commit failed')
          }
          return value
        } catch (error) {
          if (!owner) {
            f.allocations.clear()
            for (const [key, row] of allocations) f.allocations.set(key, row)
            f.legacy.clear()
            for (const [key, row] of legacyUploads) f.legacy.set(key, row)
            status = priorStatus
          }
          throw error
        }
      })
      const delegate = legacy
        ? prismaMock.mcpMediaLegacyUpload
        : prismaMock.mcpMediaAllocation
      const update = delegate.update.getMockImplementation()!
      delegate.update.mockImplementation((args) => {
        if (failure === 'write' && args.data.uploadTerminal && !failed) {
          failed = true
          throw new Error('write failed')
        }
        return update(args as never) as never
      })
      const guard = createMediaMutationGuard(
        {
          authorityUrl: 'https://authority.example',
          authoritySecret: 'controlled-secret'
        },
        prismaMock
      )

      await expect(
        guard.run(
          { id: source.id },
          async () => {
            await retainUploadObservation(scoped, source, {
              assetId: 'original-asset',
              terminal: 'mux_asset:deleted'
            })
            if (failure === 'cleanup') throw new Error('cleanup failed')
          },
          true
        )
      ).rejects.toThrow(failure + ' failed')

      const retained = legacy
        ? [...f.legacy.values()][0]
        : [...f.allocations.values()].find(
            (row) => row.resourceId === source.id
          )!
      expect(retained).toMatchObject({
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset',
        uploadTerminal: 'mux_asset:deleted',
        uploadObservedAt: expect.any(Date)
      })
      const input = mediaStartInput.parse({
        journeyId: 'journey',
        kind: 'video_upload',
        idempotencyKey: 'fresh',
        file: {
          name: 'fresh.mp4',
          mime: 'video/mp4',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      })
      await expect(
        prismaMock.$transaction((tx) =>
          reserveMediaAllocation(
            tx,
            {
              userId: 'alice',
              connectionId: 'fresh-connection',
              journeyId: 'journey'
            },
            input
          )
        )
      ).resolves.toMatchObject({ created: true })
      expect(status).toBe('external')
      await retainUploadObservation(scoped, source, {
        assetId: 'original-asset'
      })
      expect(retained.uploadTerminal).toBe('mux_asset:deleted')
      expect(query).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        'alice'
      )
    }
  )

  it('keeps confirmed readiness after ordinary records are deleted', async () => {
    const f = fixture()
    prismaMock.cloudflareImage.findUnique.mockResolvedValue(null)
    await retainUploadObservation(prismaMock, f.source, {
      terminal: 'cloudflare:ready'
    })
    expect(f.allocation.uploadTerminal).toBe('cloudflare:ready')
    expect(f.allocation.uploadObservedAt).toBeInstanceOf(Date)
    expect(prismaMock.mcpMediaUser.createMany).toHaveBeenCalledWith({
      data: { userId: 'alice' },
      skipDuplicates: true
    })
    expect(prismaMock.$transaction).toHaveBeenCalledOnce()
  })

  it('retains a legacy observation and replay binding even after ordinary cleanup', async () => {
    const f = fixture()
    f.allocations.clear()
    prismaMock.cloudflareImage.findUnique.mockResolvedValue(null)
    await retainUploadObservation(prismaMock, f.source, {
      terminal: 'cloudflare:ready'
    })
    const row = [...f.legacy.values()][0]
    expect(row).toMatchObject({
      id: f.source.id,
      mcpUpload: f.source.mcpUpload,
      uploadProviderId: f.source.id,
      uploadTerminal: 'cloudflare:ready'
    })
  })

  it.each(['allocation', 'existing legacy', 'new legacy'])(
    'retains known Mux identities on %s without releasing capacity',
    async (claim) => {
      const f = fixture()
      f.allocation.kind = 'video_upload'
      f.allocation.uploadProviderId = null
      const source = {
        ...f.source,
        kind: 'video_upload',
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset'
      }
      if (claim !== 'allocation') f.allocations.clear()
      if (claim === 'existing legacy')
        f.legacy.set(JSON.stringify([source.kind, source.id]), {
          ...source,
          uploadProviderId: null,
          uploadAssetId: null,
          uploadTerminal: null,
          uploadObservedAt: null,
          uploadNextObservationAt: null
        })
      await retainUploadObservation(prismaMock, source, {
        assetId: source.uploadAssetId
      })
      const retained =
        claim === 'allocation' ? f.allocation : [...f.legacy.values()][0]
      expect(retained).toMatchObject({
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset',
        uploadTerminal: null
      })
      expect(prismaMock.$transaction).toHaveBeenCalledOnce()
      expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        source.userId
      )
      if (claim !== 'allocation')
        expect(retained).toMatchObject({ mcpUpload: source.mcpUpload })
    }
  )

  it('fills a legacy Mux upload ID while its asset is still unknown', async () => {
    const f = fixture()
    f.allocations.clear()
    const source = {
      ...f.source,
      kind: 'video_upload',
      uploadProviderId: 'original-upload',
      uploadAssetId: null
    }
    f.legacy.set(JSON.stringify([source.kind, source.id]), {
      ...source,
      uploadProviderId: null,
      uploadTerminal: null,
      uploadObservedAt: null,
      uploadNextObservationAt: null
    })
    await retainUploadObservation(prismaMock, source, {})
    expect([...f.legacy.values()][0]).toMatchObject({
      uploadProviderId: 'original-upload',
      uploadAssetId: null,
      uploadTerminal: null,
      mcpUpload: source.mcpUpload
    })
  })

  it('does not overwrite a terminal outcome or original provider identity', async () => {
    const f = fixture()
    f.allocation.uploadTerminal = 'executor:undispatched'
    await retainUploadObservation(prismaMock, f.source, {
      terminal: 'cloudflare:ready'
    })
    expect(f.allocation.uploadTerminal).toBe('executor:undispatched')
    f.allocation.uploadTerminal = null
    f.allocation.uploadProviderId = 'other-image'
    await retainUploadObservation(prismaMock, f.source, {
      terminal: 'cloudflare:ready'
    })
    expect(f.allocation.uploadTerminal).toBeNull()
  })

  it('retains a claim after a positive fence and rejects a stale claim identity', async () => {
    const f = fixture()
    await retainUndispatchedUpload(prismaMock, {
      ...f.allocation,
      resourceId: 'other-image'
    })
    expect(f.allocation.uploadTerminal).toBeNull()
    await retainUndispatchedUpload(prismaMock, f.allocation)
    expect(f.allocation.uploadTerminal).toBe('executor:undispatched')
    expect(f.allocations.size).toBe(1)
  })

  it('rejects evidence from a different replay binding', async () => {
    const f = fixture()
    f.source.mcpUpload.payloadHash = 'other-payload'
    await retainUploadObservation(prismaMock, f.source, {
      terminal: 'cloudflare:ready'
    })
    expect(f.allocation.uploadTerminal).toBeNull()
    expect(f.legacy.size).toBe(0)
  })

  it('does not overwrite an already recorded Mux asset identity', async () => {
    const f = fixture()
    f.allocation.kind = 'video_upload'
    f.allocation.uploadAssetId = 'original-asset'
    await retainUploadObservation(
      prismaMock,
      { ...f.source, kind: 'video_upload' },
      { assetId: 'different-asset', terminal: 'mux_asset:ready' }
    )
    expect(f.allocation.uploadTerminal).toBeNull()
    expect(f.allocation.uploadAssetId).toBe('original-asset')
  })
})
