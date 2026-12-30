import {
  type McpMediaAllocation,
  mediaTransactionScope
} from '@core/prisma/media/client'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import {
  retainLegacyUpload,
  retainUndispatchedUpload,
  retainUploadObservation,
  withUploadObservationRecovery,
  withUploadUserLock
} from './mcpMediaUploadEvidence'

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

      const source = {
        ...f.source,
        kind: 'video_upload',
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset'
      }
      const sourceTransaction = async () => {
        const allocations = structuredClone([...f.allocations])
        const legacyUploads = structuredClone([...f.legacy])
        try {
          await mediaTransactionScope.run(prismaMock, async () => {
            await retainUploadObservation(prismaMock, source, {
              assetId: 'original-asset',
              terminal: 'mux_asset:deleted'
            })
            if (failure === 'cleanup') throw new Error('cleanup failed')
          })
          throw new Error('commit failed')
        } catch (error) {
          f.allocations.clear()
          for (const [key, row] of allocations) f.allocations.set(key, row)
          f.legacy.clear()
          for (const [key, row] of legacyUploads) f.legacy.set(key, row)
          throw error
        }
      }
      let failed = false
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
      await expect(
        withUploadObservationRecovery(prismaMock, sourceTransaction)
      ).rejects.toThrow(failure + ' failed')

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
      expect(delegate.update).toHaveBeenCalledTimes(2)
      expect(mediaTransactionScope.getStore()).toBeUndefined()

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

      await retainUploadObservation(prismaMock, source, {
        assetId: 'original-asset'
      })
      expect(retained.uploadTerminal).toBe('mux_asset:deleted')
      expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        'alice'
      )
    }
  )

  it.each([false, true])(
    'retries a standalone confirmed deletion write in a fresh transaction, legacy: %s',
    async (legacy) => {
      const f = fixture()
      f.allocation.kind = 'video_upload'
      const source = { ...f.source, kind: 'video_upload' }
      if (legacy) f.allocations.clear()
      const delegate = legacy
        ? prismaMock.mcpMediaLegacyUpload
        : prismaMock.mcpMediaAllocation
      delegate.update.mockRejectedValueOnce(new Error('evidence write failed'))

      await retainUploadObservation(prismaMock, source, {
        assetId: 'original-asset',
        terminal: 'mux_asset:deleted'
      })

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
      expect(delegate.update).toHaveBeenCalledTimes(2)
      const retained = legacy
        ? [...f.legacy.values()][0]
        : [...f.allocations.values()][0]
      expect(retained).toMatchObject({
        uploadAssetId: 'original-asset',
        uploadTerminal: 'mux_asset:deleted'
      })
    }
  )

  it('reports a confirmed deletion write failure after the fresh retry fails', async () => {
    const f = fixture()
    prismaMock.mcpMediaAllocation.update.mockRejectedValue(
      new Error('evidence write failed')
    )

    await expect(
      retainUploadObservation(prismaMock, f.source, {
        assetId: 'original-asset',
        terminal: 'mux_asset:deleted'
      })
    ).rejects.toThrow('evidence write failed')

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
  })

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

  it.each([false, true])(
    'retains one unresolved legacy image claim racing its first snapshot, snapshot first: %s',
    async (snapshotFirst) => {
      const f = fixture()
      f.allocations.clear()
      const nextObservation = new Date(Date.now() + 300_000)
      const snapshot = () =>
        withUploadUserLock(prismaMock, f.source.userId, async (tx) => {
          const retained = await retainLegacyUpload(tx, f.source)
          await tx.mcpMediaLegacyUpload.update({
            where: { kind_id: { kind: retained.kind, id: retained.id } },
            data: { uploadNextObservationAt: nextObservation }
          })
        })
      const deletion = () => retainUploadObservation(prismaMock, f.source, {})
      await Promise.all(
        snapshotFirst ? [snapshot(), deletion()] : [deletion(), snapshot()]
      )

      expect(f.allocations.size).toBe(0)
      expect(f.legacy.size).toBe(1)
      expect([...f.legacy.values()][0]).toMatchObject({
        ...f.source,
        uploadTerminal: null,
        uploadNextObservationAt: nextObservation
      })
      expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        f.source.userId
      )
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
    }
  )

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

  describe.each([false, true])('binding consistency, legacy: %s', (legacy) => {
    it.each(['connectionId', 'journeyId', 'payloadHash'] as const)(
      'rejects readiness from a different replay %s without releasing capacity',
      async (field) => {
        const f = fixture()
        const observedAt = new Date('2026-01-01T00:00:00Z')
        f.allocation.uploadObservedAt = observedAt
        if (legacy) {
          f.allocations.clear()
          await retainLegacyUpload(prismaMock, f.source)
          await prismaMock.mcpMediaLegacyUpload.update({
            where: { kind_id: { kind: f.source.kind, id: f.source.id } },
            data: { uploadObservedAt: observedAt }
          })
        }
        const before = structuredClone([
          ...f.allocations.values(),
          ...f.legacy.values()
        ])
        await retainUploadObservation(
          prismaMock,
          {
            ...f.source,
            mcpUpload: { ...f.source.mcpUpload, [field]: 'unrelated' }
          },
          { terminal: 'cloudflare:ready' }
        )
        const retained = [...f.allocations.values(), ...f.legacy.values()]
        expect(retained).toEqual(before)
        expect(retained.filter((row) => !row.uploadTerminal)).toHaveLength(1)
        expect(f.legacy.size).toBe(legacy ? 1 : 0)
      }
    )

    it('records matching readiness when unrelated client metadata changes', async () => {
      const f = fixture()
      if (legacy) {
        f.allocations.clear()
        await retainLegacyUpload(prismaMock, f.source)
      }

      await retainUploadObservation(
        prismaMock,
        {
          ...f.source,
          mcpUpload: { ...f.source.mcpUpload, clientName: 'updated-client' }
        },
        { terminal: 'cloudflare:ready' }
      )

      const retained = [...f.allocations.values(), ...f.legacy.values()]
      expect(retained).toHaveLength(1)
      expect(retained[0]).toMatchObject({
        uploadTerminal: 'cloudflare:ready',
        uploadObservedAt: expect.any(Date)
      })
      expect(retained.filter((row) => !row.uploadTerminal)).toHaveLength(0)
    })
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
