import type { McpMediaAllocation } from '@core/prisma/media/client'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import {
  retainUndispatchedUpload,
  retainUploadObservation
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
