import type { McpMediaAllocation } from '@core/prisma/media/client'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'
import { logger } from '../logger'
import { getUpload, getVideo } from '../schema/mux/video/service'

import {
  createUploadLifecycle,
  uploadObserver
} from './mcpMediaUploadLifecycle'

vi.mock('../logger', () => ({ logger: { error: vi.fn() } }))

vi.mock('../schema/mux/video/service', () => ({
  getUpload: vi.fn(),
  getVideo: vi.fn()
}))
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}
function fixture(kind: 'image_upload' | 'video_upload' = 'image_upload') {
  const allocations = mockMediaAllocations(prismaMock)
  const records = new Map<string, { id: string }>()
  const seed = (kind: 'image_upload' | 'video_upload', key = 'file') => {
    const record = { id: kind === 'image_upload' ? 'mcp-' + key : key }
    const allocation: McpMediaAllocation = {
      connectionId: 'connection-' + key,
      key,
      userId: 'alice',
      journeyId: 'journey',
      kind,
      payloadHash: 'hash',
      resourceId: record.id,
      uploadProviderId: kind === 'image_upload' ? record.id : 'mux-upload-id',
      uploadAssetId: null,
      uploadTerminal: null,
      uploadObservedAt: null,
      uploadNextObservationAt: null
    }
    allocations.set(JSON.stringify([allocation.connectionId, key]), allocation)
    records.set(record.id, record)
    return record
  }
  const record = seed(kind)
  return { allocations, records, record, seed }
}
function legacyFixture(
  kind: 'image_upload' | 'video_upload' = 'image_upload',
  tombstoneOnly = false
) {
  const f = fixture(kind)
  f.allocations.clear()
  const legacy = mockLegacyUploads(prismaMock)
  const record = {
    id: f.record.id,
    kind,
    userId: 'alice',
    teamId: 'team',
    mcpUpload: {
      connectionId: 'legacy-connection',
      journeyId: 'journey',
      payloadHash: 'original-hash'
    },
    uploadId: 'original-upload',
    assetId: null
  }
  const ordinary =
    kind === 'image_upload' ? prismaMock.cloudflareImage : prismaMock.muxVideo
  ordinary.findUnique.mockResolvedValue(record as never)
  if (tombstoneOnly) {
    legacy.set(JSON.stringify([kind, record.id]), {
      ...record,
      uploadProviderId: kind === 'image_upload' ? record.id : record.uploadId,
      uploadAssetId: null,
      uploadTerminal: null,
      uploadObservedAt: null,
      uploadNextObservationAt: null
    })
    ordinary.findUnique.mockResolvedValue(null)
  }
  const raw = prismaMock.$queryRaw.getMockImplementation()!
  prismaMock.$queryRaw.mockImplementation((query, ...values) => {
    if (
      Array.isArray(query) &&
      query.join('').includes('upload_observation_candidates')
    ) {
      const current = [...legacy.values()][0]
      return Promise.resolve(
        current?.uploadTerminal
          ? []
          : [
              {
                source: 'legacy',
                scheduled: current?.uploadNextObservationAt != null,
                userId: 'alice',
                kind,
                resourceId: record.id
              }
            ]
      ) as never
    }
    return raw(query, ...values)
  })

  return { ...f, legacy, ordinary, record }
}

describe('upload lifecycle observations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'))
  })

  afterEach(() => vi.useRealTimers())

  it('rejects a failed candidate query and can retry the pass', async () => {
    const f = fixture()
    prismaMock.$queryRaw.mockRejectedValueOnce(
      new Error('candidate query failed')
    )
    const observe = vi.fn(async () => ({
      terminal: 'cloudflare:ready' as const
    }))
    const worker = createUploadLifecycle(prismaMock, observe)

    await expect(worker.recover()).rejects.toThrow('candidate query failed')
    expect(observe).not.toHaveBeenCalled()
    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    await worker.recover()
    expect(observe).toHaveBeenCalledOnce()
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'cloudflare:ready'
    )
  })

  it('logs a failed claim without leaking error details and processes the next candidate', async () => {
    const f = fixture()
    f.seed('video_upload', 'next')
    prismaMock.mcpMediaUser.createMany.mockRejectedValueOnce(
      new Error(
        'alice connection-file mcp-file https://upload.example/?secret=synthetic'
      )
    )
    const observe = vi.fn(async () => ({
      terminal: 'mux_asset:ready' as const
    }))
    const worker = createUploadLifecycle(prismaMock, observe)

    await worker.recover()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_media_upload_reconciliation_failed',
      phase: 'claim'
    })
    expect(observe).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ resourceId: 'next' })
    )
    expect(
      [...f.allocations.values()].map((row) => row.uploadTerminal)
    ).toEqual([null, 'mux_asset:ready'])
    await worker.recover()
    expect(observe).toHaveBeenCalledTimes(2)
  })

  it('keeps capacity charged after a failed terminal write, isolates candidates and retries after the lease', async () => {
    const f = fixture()
    f.seed('image_upload', 'next')
    const update = prismaMock.mcpMediaAllocation.update.getMockImplementation()!
    prismaMock.mcpMediaAllocation.update
      .mockImplementationOnce(update)
      .mockRejectedValueOnce(
        new Error('alice mcp-file signed-url secret provider-payload')
      )
    const observe = vi.fn(async () => ({
      terminal: 'cloudflare:ready' as const
    }))
    const worker = createUploadLifecycle(prismaMock, observe)

    await worker.recover()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_media_upload_reconciliation_failed',
      phase: 'record_observation'
    })
    expect(observe).toHaveBeenCalledTimes(2)
    expect([...f.allocations.values()]).toMatchObject([
      { uploadTerminal: null, uploadObservedAt: null },
      { uploadTerminal: 'cloudflare:ready' }
    ])
    await worker.recover()
    expect(observe).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(300000)
    await worker.recover()
    expect(observe).toHaveBeenCalledTimes(3)
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'cloudflare:ready'
    )
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'observes charged legacy %s without replay and retains the original binding',
    async (kind) => {
      const { allocations, legacy, ordinary, record } = legacyFixture(kind)
      const observe = vi.fn(async () => ({
        terminal:
          kind === 'image_upload'
            ? ('cloudflare:ready' as const)
            : ('mux_asset:ready' as const),
        ...(kind === 'video_upload' ? { assetId: 'original-asset' } : {})
      }))
      await createUploadLifecycle(prismaMock, observe).recover()
      expect(observe).toHaveBeenCalledOnce()
      expect([...legacy.values()][0]).toMatchObject({
        id: record.id,
        userId: 'alice',
        mcpUpload: record.mcpUpload,
        uploadTerminal:
          kind === 'image_upload' ? 'cloudflare:ready' : 'mux_asset:ready'
      })
      expect(allocations.size).toBe(0)
      ordinary.findUnique.mockResolvedValue(null)
      await createUploadLifecycle(prismaMock, observe).recover()
      expect(observe).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'observes a deleted legacy %s on its retained provider identity',
    async (kind) => {
      const f = legacyFixture(kind, true)
      const observe = vi.fn(async () => ({
        terminal:
          kind === 'image_upload'
            ? ('cloudflare:ready' as const)
            : ('mux_upload:timed_out' as const)
      }))
      await createUploadLifecycle(prismaMock, observe).recover()
      expect(observe).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceId: f.record.id,
          uploadProviderId:
            kind === 'image_upload' ? f.record.id : 'original-upload'
        })
      )
      expect([...f.legacy.values()][0].uploadTerminal).toBeTruthy()
    }
  )

  it('leases legacy observations across replicas and retains inconclusive work after ordinary deletion', async () => {
    const f = legacyFixture('video_upload'),
      entered = deferred(),
      release = deferred()
    const observe = vi.fn(async () => {
      entered.resolve()
      await release.promise
      return {}
    })
    const pending = createUploadLifecycle(prismaMock, observe).recover()
    await entered.promise
    f.ordinary.findUnique.mockResolvedValue(null)
    await createUploadLifecycle(prismaMock, observe).recover()
    expect(observe).toHaveBeenCalledOnce()
    release.resolve()
    await pending
    expect([...f.legacy.values()][0]).toMatchObject({
      uploadTerminal: null,
      uploadProviderId: 'original-upload'
    })
  })

  it('uses a deletion tombstone when the ordinary image disappears after candidate selection', async () => {
    const f = legacyFixture('image_upload')
    const raw = prismaMock.$queryRaw.getMockImplementation()!
    prismaMock.$queryRaw.mockImplementation((query, ...values) => {
      if (
        Array.isArray(query) &&
        query.join('').includes('upload_observation_candidates')
      ) {
        f.ordinary.findUnique.mockResolvedValue(null)
        f.legacy.set(JSON.stringify(['image_upload', f.record.id]), {
          id: f.record.id,
          kind: 'image_upload',
          userId: f.record.userId,
          teamId: f.record.teamId,
          mcpUpload: f.record.mcpUpload,
          uploadProviderId: f.record.id,
          uploadAssetId: null,
          uploadTerminal: null,
          uploadObservedAt: null,
          uploadNextObservationAt: null
        })
      }
      return raw(query, ...values)
    })
    const observe = vi.fn(async () => ({}))
    const lifecycle = createUploadLifecycle(prismaMock, observe)
    await lifecycle.recover()

    expect(observe).toHaveBeenCalledExactlyOnceWith({
      kind: 'image_upload',
      resourceId: f.record.id,
      uploadProviderId: f.record.id,
      uploadAssetId: null
    })
    expect([...f.legacy.values()][0]).toMatchObject({
      mcpUpload: f.record.mcpUpload,
      uploadTerminal: null
    })
  })

  it('retains a deleted legacy Mux claim until its original upload confirms expiry', async () => {
    const f = legacyFixture('video_upload', true)
    vi.mocked(getUpload)
      .mockRejectedValueOnce(new Error('Inconclusive'))
      .mockResolvedValueOnce({
        id: 'original-upload',
        status: 'timed_out'
      } as never)
    const worker = createUploadLifecycle(prismaMock, uploadObserver({}))
    await worker.recover()
    expect([...f.legacy.values()][0]).toMatchObject({
      uploadProviderId: 'original-upload',
      uploadAssetId: null,
      uploadTerminal: null
    })
    vi.setSystemTime(new Date(Date.now() + 300001))
    await worker.recover()
    expect(getUpload).toHaveBeenCalledTimes(2)
    expect(getUpload).toHaveBeenLastCalledWith('original-upload', true, true)
    expect([...f.legacy.values()][0]).toMatchObject({
      uploadProviderId: 'original-upload',
      uploadTerminal: 'mux_upload:timed_out'
    })
    expect(f.allocations.size).toBe(0)
  })

  it('keeps terminal evidence when exact replay adopts a legacy claim during observation', async () => {
    const f = legacyFixture(),
      entered = deferred(),
      release = deferred()
    const pending = createUploadLifecycle(prismaMock, async () => {
      entered.resolve()
      await release.promise
      return { terminal: 'cloudflare:ready' }
    }).recover()
    await entered.promise
    const legacy = [...f.legacy.values()][0]
    const allocation: McpMediaAllocation = {
      connectionId: f.record.mcpUpload.connectionId,
      key: 'original-key',
      userId: 'alice',
      journeyId: 'journey',
      kind: 'image_upload',
      payloadHash: 'original-hash',
      resourceId: f.record.id,
      uploadProviderId: legacy.uploadProviderId,
      uploadAssetId: null,
      uploadTerminal: null,
      uploadObservedAt: null,
      uploadNextObservationAt: legacy.uploadNextObservationAt
    }
    f.allocations.set(
      JSON.stringify([allocation.connectionId, allocation.key]),
      allocation
    )
    prismaMock.mcpMediaAllocation.findFirst.mockResolvedValue(allocation)
    f.ordinary.findUnique.mockResolvedValue(null)
    release.resolve()
    await pending
    expect(allocation.uploadTerminal).toBe('cloudflare:ready')
    expect([...f.legacy.values()][0].uploadTerminal).toBe('cloudflare:ready')
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'reconciles %s without client polling or an ordinary record',
    async (kind) => {
      const f = fixture(kind)
      const record = f.record
      f.records.delete(record.id)
      const observe = vi.fn(async () => ({
        terminal:
          kind === 'image_upload'
            ? ('cloudflare:ready' as const)
            : ('mux_asset:ready' as const),
        ...(kind === 'video_upload' ? { assetId: 'mux-asset' } : {})
      }))
      const worker = createUploadLifecycle(prismaMock, observe)
      await worker.recover()
      expect(observe).toHaveBeenCalledOnce()
      const allocation = [...f.allocations.values()][0]
      expect(allocation.uploadTerminal).toBe(
        kind === 'image_upload' ? 'cloudflare:ready' : 'mux_asset:ready'
      )
      expect(allocation.uploadProviderId).toBe(
        kind === 'image_upload' ? record.id : 'mux-upload-id'
      )
      expect(allocation.uploadObservedAt).toEqual(new Date())
      await worker.recover()
      expect(observe).toHaveBeenCalledOnce()
    }
  )

  it('retains ambiguous capacity and observes late success on the original identity', async () => {
    const f = fixture()
    const record = f.record
    f.records.clear()
    const observe = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue({ terminal: 'cloudflare:ready' })
    const worker = createUploadLifecycle(prismaMock, observe)
    await worker.recover()
    vi.setSystemTime(new Date(Date.now() + 86400000))
    await worker.recover()
    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    expect(logger.error).not.toHaveBeenCalled()
    vi.setSystemTime(new Date(Date.now() + 60000))
    await worker.recover()
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'cloudflare:ready'
    )
    expect(
      observe.mock.calls.every(
        ([allocation]) => allocation.resourceId === record.id
      )
    ).toBe(true)
  })

  it('leases provider observation across replicas outside the user transaction', async () => {
    const f = fixture('video_upload')
    const entered = deferred(),
      release = deferred()
    const observe = vi.fn(async () => {
      entered.resolve()
      await release.promise
      return { terminal: 'mux_upload:timed_out' as const }
    })
    const first = createUploadLifecycle(prismaMock, observe)
    const second = createUploadLifecycle(prismaMock, observe)
    const pending = first.recover()
    await entered.promise
    await second.recover()
    expect(observe).toHaveBeenCalledOnce()
    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    release.resolve()
    await pending
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'mux_upload:timed_out'
    )
  })

  it('discards an observation whose lease was replaced while the provider responded', async () => {
    const f = fixture()
    const entered = deferred(),
      release = deferred()
    const observe = vi.fn(async () => {
      entered.resolve()
      await release.promise
      return { terminal: 'cloudflare:ready' as const }
    })
    const pending = createUploadLifecycle(prismaMock, observe).recover()
    await entered.promise
    vi.setSystemTime(new Date(Date.now() + 300001))
    await createUploadLifecycle(prismaMock, async () => ({})).recover()
    release.resolve()
    await pending
    expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
  })

  it('observes a Mux identity retained after a null-identity lease and ordinary deletion', async () => {
    const f = fixture('video_upload')
    const allocation = [...f.allocations.values()][0]
    allocation.uploadProviderId = null
    f.records.clear()
    prismaMock.muxVideo.findUnique.mockResolvedValue(null)
    const entered = deferred()
    const release = deferred()
    const observe = vi
      .fn()
      .mockImplementationOnce(async () => {
        entered.resolve()
        await release.promise
        return {}
      })
      .mockResolvedValue({ terminal: 'mux_upload:timed_out' })
    const worker = createUploadLifecycle(prismaMock, observe)
    const pending = worker.recover()
    await entered.promise
    await prismaMock.$transaction((tx) =>
      tx.mcpMediaAllocation.update({
        where: {
          connectionId_key: {
            connectionId: allocation.connectionId,
            key: allocation.key
          }
        },
        data: { uploadProviderId: 'late-upload-id' }
      })
    )
    release.resolve()
    await pending
    expect(allocation).toMatchObject({
      uploadProviderId: 'late-upload-id',
      uploadTerminal: null,
      uploadObservedAt: null
    })
    vi.setSystemTime(new Date(Date.now() + 300000))
    await worker.recover()
    expect(observe).toHaveBeenLastCalledWith({
      kind: 'video_upload',
      resourceId: allocation.resourceId,
      uploadProviderId: 'late-upload-id',
      uploadAssetId: null
    })
    expect(allocation.uploadTerminal).toBe('mux_upload:timed_out')
  })

  it.each(['errored', 'cancelled', 'timed_out'] as const)(
    'releases only provider-confirmed Mux %s',
    async (status) => {
      const f = fixture('video_upload')
      vi.mocked(getUpload).mockResolvedValue({
        id: 'mux-upload-id',
        status
      } as never)
      await createUploadLifecycle(prismaMock, uploadObserver({})).recover()
      expect([...f.allocations.values()][0].uploadTerminal).toBe(
        'mux_upload:' + status
      )
      expect(getUpload).toHaveBeenCalledWith('mux-upload-id', true, true)
    }
  )

  it('preserves the Mux asset identity through an inconclusive asset response', async () => {
    const f = fixture('video_upload')
    vi.mocked(getUpload).mockResolvedValue({
      id: 'mux-upload-id',
      status: 'asset_created',
      asset_id: 'original-asset'
    } as never)
    vi.mocked(getVideo).mockRejectedValueOnce(new Error('Inconclusive'))
    const worker = createUploadLifecycle(prismaMock, uploadObserver({}))
    await worker.recover()
    expect([...f.allocations.values()][0]).toMatchObject({
      uploadAssetId: 'original-asset',
      uploadTerminal: null
    })
    f.records.clear()
    vi.setSystemTime(new Date(Date.now() + 60000))
    vi.mocked(getVideo).mockResolvedValue({
      id: 'original-asset',
      status: 'ready'
    } as never)
    await worker.recover()
    expect(getUpload).toHaveBeenCalledOnce()
    expect(getVideo).toHaveBeenLastCalledWith('original-asset', true, true)
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'mux_asset:ready'
    )
  })

  it.each([404, 503, 200])(
    'keeps inconclusive Cloudflare HTTP %s evidence active',
    async (status) => {
      const f = fixture()
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json(
            {
              success: true,
              result: { id: [...f.allocations.values()][0].resourceId }
            },
            { status }
          )
        )
      )
      try {
        await createUploadLifecycle(
          prismaMock,
          uploadObserver({
            CLOUDFLARE_ACCOUNT_ID: 'account',
            CLOUDFLARE_IMAGES_TOKEN: 'synthetic'
          })
        ).recover()
        expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('records authenticated Cloudflare readiness after deletion of the ordinary asset', async () => {
    const f = fixture()
    const image = f.record
    f.records.clear()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          success: true,
          result: { id: image.id, uploaded: '2026-12-18T00:00:00Z' }
        })
      )
    )
    try {
      await createUploadLifecycle(
        prismaMock,
        uploadObserver({
          CLOUDFLARE_ACCOUNT_ID: 'account',
          CLOUDFLARE_IMAGES_TOKEN: 'synthetic'
        })
      ).recover()
      expect([...f.allocations.values()][0].uploadTerminal).toBe(
        'cloudflare:ready'
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps an explicit Cloudflare draft active despite its uploaded timestamp', async () => {
    const f = fixture()
    const image = f.record
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          success: true,
          result: {
            id: image.id,
            draft: true,
            uploaded: '2026-12-18T00:00:00Z'
          }
        })
      )
    )
    try {
      await createUploadLifecycle(
        prismaMock,
        uploadObserver({
          CLOUDFLARE_ACCOUNT_ID: 'account',
          CLOUDFLARE_IMAGES_TOKEN: 'synthetic'
        })
      ).recover()
      expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('bounds each worker observation batch and progresses beyond unresolved claims', async () => {
    const f = fixture()
    f.allocations.clear()
    for (let index = 0; index < 12; index++) {
      f.seed('image_upload', String(index))
    }
    const observe = vi.fn(async () => ({}))
    const worker = createUploadLifecycle(prismaMock, observe)
    await worker.recover()
    expect(observe).toHaveBeenCalledTimes(10)
    await worker.recover()
    expect(observe).toHaveBeenCalledTimes(12)
    expect(
      [...f.allocations.values()].every(
        (allocation) => allocation.uploadTerminal === null
      )
    ).toBe(true)
  })

  it.each([
    ['lock', false],
    ['update', false],
    ['lock', true],
    ['update', true]
  ] as const)(
    'rotates past ten persistent claim %s failures with scheduled=%s to observe ready work',
    async (failure, scheduled) => {
      const f = fixture()
      f.allocations.clear()
      for (let index = 0; index < 10; index++)
        f.seed('image_upload', `a-failing-${index}`)
      f.seed('image_upload', 'z-ready')
      if (scheduled)
        for (const allocation of f.allocations.values())
          allocation.uploadNextObservationAt = new Date(Date.now() - 60000)
      const update =
        prismaMock.mcpMediaAllocation.update.getMockImplementation()!
      if (failure === 'lock') {
        prismaMock.mcpMediaUser.createMany.mockImplementation(
          ({ data } = { data: [] }) => {
            if (!Array.isArray(data) && data.userId === 'alice')
              throw new Error('Unavailable')
            return Promise.resolve({ count: 0 }) as never
          }
        )
        for (const allocation of f.allocations.values())
          if (allocation.key === 'z-ready') allocation.userId = 'bob'
      } else {
        prismaMock.mcpMediaAllocation.update.mockImplementation((args) => {
          if (args.where.connectionId_key?.key.startsWith('a-failing'))
            throw new Error('Unavailable')
          return update(args)
        })
      }
      const observe = vi.fn(async () => ({
        terminal: 'cloudflare:ready' as const
      }))
      const worker = createUploadLifecycle(prismaMock, observe)

      for (let pass = 0; pass < 3; pass++) {
        const observations = observe.mock.calls.length
        await worker.recover()
        expect(observe.mock.calls.length - observations).toBeLessThanOrEqual(10)
      }

      expect(observe).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ resourceId: 'mcp-z-ready' })
      )
      expect(
        [...f.allocations.values()].find((row) => row.key === 'z-ready')
      ).toMatchObject({ uploadTerminal: 'cloudflare:ready' })
      expect(
        [...f.allocations.values()].filter((row) => !row.uploadTerminal)
      ).toHaveLength(10)
      prismaMock.mcpMediaUser.createMany.mockResolvedValue({ count: 0 })
      prismaMock.mcpMediaAllocation.update.mockImplementation(update)
      await worker.recover()
      expect(
        [...f.allocations.values()].every((row) => row.uploadTerminal)
      ).toBe(true)
    }
  )

  it('observes an overdue retry despite ten fresh arrivals on every pass', async () => {
    const f = fixture()
    const overdue = [...f.allocations.values()][0]
    overdue.uploadNextObservationAt = new Date(Date.now() - 60000)
    const observe = vi.fn(async () => ({
      terminal: 'cloudflare:ready' as const
    }))
    const worker = createUploadLifecycle(prismaMock, observe)

    for (let pass = 0; pass < 3; pass++) {
      for (let index = 0; index < 10; index++)
        f.seed('image_upload', `new-${pass}-${index}`)
      const observations = observe.mock.calls.length
      await worker.recover()
      expect(observe.mock.calls.length - observations).toBeLessThanOrEqual(10)
      vi.advanceTimersByTime(60000)
    }

    expect(overdue.uploadTerminal).toBe('cloudflare:ready')
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: f.record.id })
    )
  })
})
