import { GraphQLError } from 'graphql'

import {
  type McpMediaExecution,
  Prisma,
  configureMediaWriteGuard,
  mediaTransactionScope
} from '@core/prisma/media/client'
import { readRequest } from '@core/yoga/mcp/readContract'

import { journeysPrismaMock } from '../../test/journeysPrismaMock'
import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import {
  type McpUploadContext,
  allocateMcpImageUpload,
  allocateMcpVideoUpload,
  reserveMcpUpload
} from './mcpMediaUpload'
import { retainUndispatchedUpload } from './mcpMediaUploadEvidence'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

function fixture(kind: 'image_upload' | 'video_upload' = 'image_upload') {
  const allocations = mockMediaAllocations(prismaMock)
  const receipts = new Map<string, McpMediaExecution>()
  prismaMock.mcpMediaExecution.create.mockImplementation(({ data }) => {
    const receipt = {
      createdAt: new Date(),
      jobId: null,
      executor: null,
      completedAt: null,
      reportedAt: null,
      ...data
    } as McpMediaExecution
    receipts.set(receipt.id, receipt)
    return Promise.resolve(receipt) as never
  })
  prismaMock.mcpMediaExecution.updateMany.mockImplementation(
    ({ where, data }) => {
      const receipt = receipts.get(where?.id as string)
      if (!receipt || receipt.status !== where?.status)
        return Promise.resolve({ count: 0 }) as never
      Object.assign(receipt, data)
      return Promise.resolve({ count: 1 }) as never
    }
  )
  let sourceBusy = false
  const sourceGuard = vi.fn()
  configureMediaWriteGuard(async (_intent, operation) => {
    sourceGuard()
    if (sourceBusy)
      throw new GraphQLError('Media source is busy', {
        extensions: { code: 'PERMISSION_CHANGE_PENDING' }
      })
    return prismaMock.$transaction((tx) =>
      mediaTransactionScope.run(tx, operation)
    )
  })
  const records = new Map<string, Record<string, unknown>>()
  let revoked = false
  journeysPrismaMock.journey.findUnique.mockResolvedValue({
    teamId: 'team',
    team: { userTeams: [{ id: 'membership' }] }
  } as never)
  const delegate =
    kind === 'image_upload' ? prismaMock.cloudflareImage : prismaMock.muxVideo
  for (const delegate of [prismaMock.cloudflareImage, prismaMock.muxVideo]) {
    delegate.findUnique.mockImplementation(
      ({ where }) => Promise.resolve(records.get(where.id!) ?? null) as never
    )
    delegate.findUniqueOrThrow.mockImplementation(({ where }) => {
      const record = records.get(where.id!)
      if (!record) throw new Error('Missing reservation')
      return Promise.resolve(record) as never
    })
    delegate.create.mockImplementation(({ data }) => {
      const id = data.id!
      if (records.has(id))
        throw new Prisma.PrismaClientKnownRequestError('Duplicate identity', {
          code: 'P2002',
          clientVersion: 'controlled'
        })
      const record = { uploadUrl: null, uploadId: null, ...data }
      records.set(id, record)
      return Promise.resolve(record) as never
    })
    delegate.update.mockImplementation(({ where, data }) => {
      const record = records.get(where.id!)
      const uploadId =
        where.AND && !Array.isArray(where.AND) && 'uploadId' in where.AND
          ? where.AND.uploadId
          : undefined
      if (
        !record ||
        (where.userId !== undefined && record.userId !== where.userId) ||
        (where.teamId !== undefined && record.teamId !== where.teamId) ||
        (where.uploadUrl !== undefined &&
          record.uploadUrl !== where.uploadUrl) ||
        (where.mcpUpload !== undefined &&
          JSON.stringify(record.mcpUpload) !==
            JSON.stringify(where.mcpUpload.equals)) ||
        (uploadId !== undefined && record.uploadId !== uploadId)
      )
        throw new Error('Record changed or missing')
      Object.assign(record, data)
      return Promise.resolve(record) as never
    })
  }
  const context: McpUploadContext = {
    userId: 'alice',
    connectionId: 'connection',
    journeyId: 'journey',
    teamId: 'team',
    grantVersion: 1,
    input: readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind,
        idempotencyKey: 'file',
        file: {
          name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
          mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    }),
    stage: 'read',
    check: vi.fn(async () => {
      if (revoked) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
    }),
    allocate: (operation) => operation()
  }
  const provider = vi.fn(async (id: string) => ({
    id:
      context.input.tool === 'journey_media_start' &&
      context.input.input.kind === 'image_upload'
        ? id
        : 'mux-upload-id',
    uploadURL: 'https://provider.example/controlled-image',
    uploadUrl: 'https://provider.example/controlled-video'
  }))
  const allocate = (uploadKind = kind) =>
    uploadKind === 'image_upload'
      ? allocateMcpImageUpload(context, {}, provider)
      : allocateMcpVideoUpload(context, {}, provider)
  return {
    allocations,
    receipts,
    sourceGuard,
    lockSource: () => {
      sourceBusy = true
    },
    unlockSource: () => {
      sourceBusy = false
    },
    allocate,
    context,
    provider,
    records,
    delegate,
    revoke: () => {
      revoked = true
    },
    restore: () => {
      revoked = false
    }
  }
}

describe('Media upload allocation lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'))
  })

  afterEach(() => vi.useRealTimers())

  it.each(['image_upload', 'video_upload'] as const)(
    'fences a late original %s callback while keeping its key spent and restoring capacity',
    async (kind) => {
      const f = fixture(kind)
      const entered = deferred(),
        resume = deferred()
      f.context.allocate = async (operation) => {
        entered.resolve()
        await resume.promise
        return operation()
      }
      const original = f.allocate()
      await entered.promise
      const allocation = [...f.allocations.values()][0]
      const receipt = [...f.receipts.values()][0]
      receipt.status = 'upload_abandoned'
      await retainUndispatchedUpload(prismaMock, allocation)
      resume.resolve()
      await expect(original).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).not.toHaveBeenCalled()
      expect(allocation.uploadTerminal).toBe('executor:undispatched')
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.allocate = (operation) => operation()
      for (const key of ['fresh-one', 'fresh-two']) {
        f.context.input.input.idempotencyKey = key
        await expect(f.allocate()).resolves.toBeDefined()
      }
      f.context.input.input.idempotencyKey = 'fresh-three'
      await expect(f.allocate()).rejects.toMatchObject({
        extensions: { code: 'LIMIT_EXCEEDED' }
      })
      expect(f.provider).toHaveBeenCalledTimes(2)
      expect(f.allocations.size).toBe(3)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'commits fenceable evidence with a fresh %s reservation before executor creation',
    async (kind) => {
      const f = fixture(kind)
      const journal = vi.fn()
      prismaMock.mcpMediaExecution.create.mockImplementationOnce(({ data }) => {
        expect(mediaTransactionScope.getStore()).toBe(prismaMock)
        expect(f.allocations.size).toBe(1)
        expect(f.records.size).toBe(1)
        journal(data)
        return Promise.resolve(data) as never
      })
      const reservation = await reserveMcpUpload(f.context)
      expect(journal).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'upload_reserved',
          staging: {
            uploadClaim: expect.objectContaining({
              resourceId: reservation.id,
              key: 'file',
              userId: 'alice',
              kind
            })
          }
        })
      )
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'keeps a fresh %s key available when an Admin deletion holds the source guard',
    async (kind) => {
      const f = fixture(kind)
      f.lockSource()
      await expect(f.allocate()).rejects.toMatchObject({
        extensions: { code: 'PERMISSION_CHANGE_PENDING' }
      })
      expect(f.allocations.size).toBe(0)
      expect(f.records.size).toBe(0)
      expect(f.delegate.create).not.toHaveBeenCalled()
      expect(f.provider).not.toHaveBeenCalled()
      f.unlockSource()
      f.delegate.create.mockImplementationOnce(({ data }) => {
        expect(mediaTransactionScope.getStore()).toBe(prismaMock)
        expect(f.allocations.size).toBe(1)
        const record = { uploadUrl: null, ...data }
        f.records.set(data.id!, record)
        return Promise.resolve(record) as never
      })
      f.provider.mockImplementationOnce(async (id) => {
        expect(mediaTransactionScope.getStore()).toBeUndefined()
        expect(f.records.has(id)).toBe(true)
        expect(f.allocations.size).toBe(1)
        return {
          id: kind === 'image_upload' ? id : 'mux-upload-id',
          uploadURL: 'https://provider.example/controlled-image',
          uploadUrl: 'https://provider.example/controlled-video'
        }
      })
      const allocated = await f.allocate()
      expect(allocated.uploadUrl).toContain('https://provider.example/')
      f.context.stage = 'output'
      expect(await f.allocate()).toEqual(allocated)
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'replays an existing %s while the source guard is held',
    async (kind) => {
      const f = fixture(kind)
      const allocated = await f.allocate()
      f.lockSource()
      f.sourceGuard.mockClear()
      f.context.stage = 'output'
      expect(await f.allocate()).toEqual(allocated)
      f.allocations.clear()
      expect(await f.allocate()).toEqual(allocated)
      expect(f.sourceGuard).not.toHaveBeenCalled()
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'rolls back a guarded %s claim when the asset insert fails',
    async (kind) => {
      const f = fixture(kind)
      f.delegate.create.mockRejectedValueOnce(new Error('Asset insert failed'))
      await expect(f.allocate()).rejects.toThrow('Asset insert failed')
      expect(f.allocations.size).toBe(0)
      expect(f.records.size).toBe(0)
      expect(f.provider).not.toHaveBeenCalled()
      expect(await f.allocate()).toMatchObject({
        uploadUrl: expect.stringContaining('https://provider.example/')
      })
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'reserves %s within an existing source transaction',
    async (kind) => {
      const f = fixture(kind)
      const reservation = await mediaTransactionScope.run(prismaMock, () =>
        reserveMcpUpload(f.context)
      )
      expect(reservation.created).toBe(true)
      expect(f.records.has(reservation.id)).toBe(true)
      expect(f.allocations.size).toBe(1)
      expect(f.sourceGuard).not.toHaveBeenCalled()
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it('refuses a third fresh file start across connections and replays at capacity', async () => {
    const f = fixture()
    const first = await f.allocate()
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    f.context.connectionId = 'second-connection'
    f.context.input = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        ...f.context.input.input,
        kind: 'video_upload',
        idempotencyKey: 'second',
        file: {
          name: 'one.mp4',
          mime: 'video/mp4',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    })
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    await f.allocate('video_upload')
    expect(f.allocations.size).toBe(2)
    f.context.connectionId = 'third-connection'
    f.context.input.input.idempotencyKey = 'third'
    await expect(f.allocate('video_upload')).rejects.toMatchObject({
      extensions: { code: 'LIMIT_EXCEEDED' }
    })
    expect(f.allocations.size).toBe(2)
    expect(f.records.size).toBe(2)
    expect(f.provider).toHaveBeenCalledTimes(2)
    f.context.connectionId = 'connection'
    f.context.input = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_upload',
        idempotencyKey: 'file',
        file: {
          name: 'one.png',
          mime: 'image/png',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      }
    })
    expect(await f.allocate()).toEqual(first)
  })

  it('allocates an image and returns its persisted custom identity after settlement', async () => {
    const f = fixture()
    const image = await f.allocate()
    expect(image).toMatchObject({
      id: expect.stringMatching(/^mcp-/),
      userId: 'alice',
      teamId: 'team',
      isAi: false,
      uploadUrl: 'https://provider.example/controlled-image'
    })
    expect(f.provider).toHaveBeenCalledExactlyOnceWith(image.id)
    expect(prismaMock.mcpMediaJob.create).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'retains a returned Mux identity after a concurrent lease with ordinary deletion %s',
    async (deleted) => {
      const f = fixture('video_upload')
      const providerEntered = deferred()
      const providerRelease = deferred()
      const leaseEntered = deferred()
      const leaseRelease = deferred()
      const retentionEntered = deferred()
      const provider = f.provider.getMockImplementation()!
      f.provider.mockImplementationOnce(async (id) => {
        providerEntered.resolve()
        await providerRelease.promise
        return provider(id)
      })
      const pending = f.allocate()
      const result = deleted
        ? expect(pending).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
        : expect(pending).resolves.toMatchObject({ uploadId: 'mux-upload-id' })
      await providerEntered.promise
      const original = [...f.allocations.values()][0]
      if (deleted) {
        f.records.delete(original.resourceId)
        f.delegate.update.mockRejectedValueOnce(new Error('Missing video'))
      }
      const lease = prismaMock.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${original.userId} FOR UPDATE`
        const snapshot = structuredClone(
          await tx.mcpMediaAllocation.findUniqueOrThrow({
            where: {
              connectionId_key: {
                connectionId: original.connectionId,
                key: original.key
              }
            }
          })
        )
        leaseEntered.resolve()
        await leaseRelease.promise
        await tx.mcpMediaAllocation.update({
          where: {
            connectionId_key: {
              connectionId: original.connectionId,
              key: original.key
            }
          },
          data: {
            uploadProviderId: snapshot.uploadProviderId,
            uploadAssetId: snapshot.uploadAssetId,
            uploadNextObservationAt: new Date(Date.now() + 300000)
          }
        })
      })
      await leaseEntered.promise
      const transaction = prismaMock.$transaction.getMockImplementation()!
      prismaMock.$transaction.mockImplementation((...args) => {
        retentionEntered.resolve()
        return transaction(...args)
      })
      const update =
        prismaMock.mcpMediaAllocation.updateMany.getMockImplementation()!
      prismaMock.mcpMediaAllocation.updateMany.mockImplementation((...args) => {
        const updated = update(...args)
        retentionEntered.resolve()
        return updated
      })
      providerRelease.resolve()
      await retentionEntered.promise
      leaseRelease.resolve()
      await lease
      await result
      expect([...f.allocations.values()][0]).toMatchObject({
        uploadProviderId: 'mux-upload-id',
        uploadAssetId: null,
        uploadTerminal: null
      })
      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.records.size).toBe(deleted ? 0 : 1)
    }
  )

  it.each(['write', 'commit'] as const)(
    'retains the returned Mux identity after an identity transaction %s failure',
    async (failure) => {
      const f = fixture('video_upload')
      const transaction = prismaMock.$transaction.getMockImplementation()!
      let failed = false
      prismaMock.$transaction.mockImplementation((operation) =>
        transaction(async (tx) => {
          const result = await (typeof operation === 'function'
            ? operation(tx)
            : Promise.all(operation))
          if (
            failure === 'commit' &&
            !failed &&
            [...f.allocations.values()].some(
              (allocation) => allocation.uploadProviderId === 'mux-upload-id'
            )
          ) {
            failed = true
            throw new Error('identity commit failed')
          }
          return result
        })
      )
      if (failure === 'write')
        prismaMock.mcpMediaAllocation.updateMany.mockRejectedValueOnce(
          new Error('identity write failed')
        )

      const allocated = await f.allocate()

      expect(allocated).toMatchObject({
        uploadId: 'mux-upload-id',
        uploadUrl: 'https://provider.example/controlled-video'
      })
      expect([...f.allocations.values()][0]).toMatchObject({
        uploadProviderId: 'mux-upload-id',
        uploadTerminal: null
      })
      expect(prismaMock.mcpMediaAllocation.updateMany).toHaveBeenCalledTimes(2)
      f.context.stage = 'output'
      await expect(f.allocate()).resolves.toEqual(allocated)
      expect(f.provider).toHaveBeenCalledExactlyOnceWith(allocated.id)
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.stage = 'read'
      f.context.input.input.idempotencyKey = 'second'
      await f.allocate()
      f.context.input.input.idempotencyKey = 'third'
      await expect(f.allocate()).rejects.toMatchObject({
        extensions: { code: 'LIMIT_EXCEEDED' }
      })
      const original = [...f.allocations.values()][0]
      original.uploadTerminal = 'mux_upload:timed_out'
      await expect(f.allocate()).resolves.toBeDefined()
      expect(f.provider).toHaveBeenCalledTimes(3)
    }
  )

  it('keeps an unresolved Mux allocation charged when both identity writes fail', async () => {
    const f = fixture('video_upload')
    prismaMock.mcpMediaAllocation.updateMany.mockRejectedValue(
      new Error('identity unavailable')
    )

    await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
    await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')

    expect(prismaMock.mcpMediaAllocation.updateMany).toHaveBeenCalledTimes(2)
    expect(f.provider).toHaveBeenCalledOnce()
    expect([...f.allocations.values()][0]).toMatchObject({
      uploadProviderId: null,
      uploadTerminal: null
    })
    expect(f.delegate.update).not.toHaveBeenCalled()
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    prismaMock.mcpMediaAllocation.updateMany.mockResolvedValue({ count: 1 })
    f.context.input.input.idempotencyKey = 'second'
    await f.allocate()
    f.context.input.input.idempotencyKey = 'third'
    await expect(f.allocate()).rejects.toMatchObject({
      extensions: { code: 'LIMIT_EXCEEDED' }
    })
    expect(f.provider).toHaveBeenCalledTimes(2)
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'replays the exact %s allocation without another provider call',
    async (kind) => {
      const f = fixture(kind)
      const allocated = await f.allocate()
      expect(allocated.id).toBe(
        kind === 'image_upload'
          ? 'mcp-d88b28b3-4464-4a6a-a2fc-e6ecbe34a61c'
          : 'd88b28b3-4464-4a6a-a2fc-e6ecbe34a61c'
      )
      expect(allocated.uploadUrl).toBe(
        kind === 'image_upload'
          ? 'https://provider.example/controlled-image'
          : 'https://provider.example/controlled-video'
      )
      if (kind === 'video_upload')
        expect(allocated).toMatchObject({
          uploadId: 'mux-upload-id',
          name: 'one.mp4'
        })
      f.context.stage = 'output'
      expect(await f.allocate()).toEqual(allocated)
      expect(f.provider).toHaveBeenCalledExactlyOnceWith(allocated.id)
      expect(f.records.size).toBe(1)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'denies a legacy %s replay with an invalid stored binding',
    async (kind) => {
      const f = fixture(kind)
      const reservation = await reserveMcpUpload(f.context)
      const record = f.records.get(reservation.id)!
      record.mcpUpload = { connectionId: 'connection', journeyId: 'journey' }
      f.allocations.clear()
      f.delegate.create.mockClear()

      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.allocations.size).toBe(0)
      expect([...f.records.values()]).toEqual([record])
      expect(f.delegate.create).not.toHaveBeenCalled()
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'denies a legacy %s replay bound to another connection',
    async (kind) => {
      const f = fixture(kind)
      const reservation = await reserveMcpUpload(f.context)
      const record = f.records.get(reservation.id)!
      record.mcpUpload = {
        ...(record.mcpUpload as Record<string, unknown>),
        connectionId: 'other-connection'
      }
      f.allocations.clear()
      f.delegate.create.mockClear()

      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.allocations.size).toBe(0)
      expect([...f.records.values()]).toEqual([record])
      expect(f.delegate.create).not.toHaveBeenCalled()
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'denies a same-journey legacy %s replay owned by another team',
    async (kind) => {
      const f = fixture(kind)
      const reservation = await reserveMcpUpload(f.context)
      const record = f.records.get(reservation.id)!
      record.teamId = 'other-team'
      f.allocations.clear()
      f.delegate.create.mockClear()

      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.allocations.size).toBe(0)
      expect([...f.records.values()]).toEqual([record])
      expect(f.delegate.create).not.toHaveBeenCalled()
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'rejects a changed %s payload under the same key',
    async (kind) => {
      const f = fixture(kind)
      await f.allocate()
      if (
        f.context.input.tool !== 'journey_media_start' ||
        f.context.input.input.kind === 'image_generation' ||
        !f.context.input.input.file
      )
        throw new Error('Wrong fixture')
      f.context.input.input.file.sha256 = 'b'.repeat(64)
      await expect(f.allocate()).rejects.toMatchObject({
        message: 'IDEMPOTENCY_KEY_REUSED',
        extensions: { code: 'IDEMPOTENCY_KEY_REUSED' }
      })
      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.records.size).toBe(1)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'never repeats an ambiguous %s provider allocation',
    async (kind) => {
      const f = fixture(kind)
      f.provider.mockRejectedValueOnce(new Error('DEPENDENCY_UNAVAILABLE'))
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      f.allocations.clear()
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.allocations.size).toBe(1)
      expect(f.provider).toHaveBeenCalledOnce()
      expect([...f.records.values()][0].uploadUrl).toBeNull()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'allocates at most once when two %s requests race to reserve',
    async (kind) => {
      const f = fixture(kind)
      const results = await Promise.allSettled([f.allocate(), f.allocate()])
      expect(
        results.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1)
      expect(
        results.find((result) => result.status === 'rejected')
      ).toMatchObject({ reason: new Error('DEPENDENCY_UNAVAILABLE') })
      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.records.size).toBe(1)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'checks current %s permission after loading replay output',
    async (kind) => {
      const f = fixture(kind),
        allocated = await f.allocate()
      f.delegate.findUniqueOrThrow.mockImplementationOnce(() => {
        f.revoke()
        return Promise.resolve(allocated) as never
      })
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'retains late %s allocation success while withholding revoked output',
    async (kind) => {
      const f = fixture(kind),
        entered = deferred(),
        release = deferred()
      const provider = f.provider.getMockImplementation()!
      f.provider.mockImplementationOnce(async (id) => {
        entered.resolve()
        await release.promise
        return provider(id)
      })
      const pending = f.allocate()
      await entered.promise
      f.revoke()
      release.resolve()
      await expect(pending).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
      expect([...f.records.values()][0].uploadUrl).toBeTruthy()
      f.restore()
      await expect(f.allocate()).resolves.toMatchObject({
        uploadUrl: expect.any(String)
      })
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it('rejects a Cloudflare response with a different custom identity', async () => {
    const f = fixture()
    f.provider.mockResolvedValueOnce({
      id: 'wrong',
      uploadURL: 'https://provider.example/controlled-image',
      uploadUrl: ''
    })
    await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
    await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
    expect(f.provider).toHaveBeenCalledOnce()
    expect([...f.records.values()][0].uploadUrl).toBeNull()
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'denies %s before reserving when current permission is withdrawn',
    async (kind) => {
      const f = fixture(kind)
      f.revoke()
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.records.size).toBe(0)
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'cannot begin a new %s allocation during protected output replay',
    async (kind) => {
      const f = fixture(kind)
      f.context.stage = 'output'
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.allocations.size).toBe(0)
      expect(f.records.size).toBe(0)
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'recovers the original %s result after one failed URL write and replays at capacity',
    async (kind) => {
      const f = fixture(kind)
      f.delegate.update.mockRejectedValueOnce(
        new Error('DEPENDENCY_UNAVAILABLE')
      )
      const allocated = await f.allocate()
      expect(allocated).toMatchObject({
        id: [...f.allocations.values()][0].resourceId,
        uploadUrl: `https://provider.example/controlled-${kind === 'image_upload' ? 'image' : 'video'}`,
        ...(kind === 'video_upload' ? { uploadId: 'mux-upload-id' } : {})
      })
      expect(f.delegate.update).toHaveBeenCalledTimes(2)
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.input.input.idempotencyKey = 'second'
      await f.allocate()
      f.context.input.input.idempotencyKey = 'file'
      for (let retry = 0; retry < 2; retry++)
        await expect(f.allocate()).resolves.toEqual(allocated)
      expect(f.provider).toHaveBeenCalledTimes(2)
      expect(
        f.provider.mock.calls.filter(([id]) => id === allocated.id)
      ).toHaveLength(1)
      f.context.input.input.idempotencyKey = 'third'
      await expect(f.allocate()).rejects.toMatchObject({
        extensions: { code: 'LIMIT_EXCEEDED' }
      })
      expect(f.records.size).toBe(2)
    }
  )

  it.each(
    (['image_upload', 'video_upload'] as const).flatMap((kind) =>
      [false, true].flatMap((firstWriteFails) =>
        [false, true].map((sourceBlocked) => ({
          kind,
          firstWriteFails,
          sourceBlocked
        }))
      )
    )
  )(
    'recovers the committed $kind result after a lost acknowledgement with first write failure $firstWriteFails and source blocked $sourceBlocked',
    async ({ kind, firstWriteFails, sourceBlocked }) => {
      const f = fixture(kind)
      if (firstWriteFails)
        f.delegate.update.mockRejectedValueOnce(new Error('URL write failed'))
      const transaction = prismaMock.$transaction.getMockImplementation()!
      let failed = false
      prismaMock.$transaction.mockImplementation(async (...args) => {
        const result = await transaction(...args)
        if (
          !failed &&
          [...f.records.values()].some((record) => record.uploadUrl)
        ) {
          failed = true
          if (sourceBlocked) f.lockSource()
          throw new Error('Commit acknowledgement lost')
        }
        return result
      })

      const allocated = await f.allocate()

      expect(allocated.uploadUrl).toBe(
        `https://provider.example/controlled-${kind === 'image_upload' ? 'image' : 'video'}`
      )
      if (kind === 'video_upload')
        expect(allocated).toMatchObject({ uploadId: 'mux-upload-id' })
      await expect(f.allocate()).resolves.toEqual(allocated)
      expect(f.delegate.update).toHaveBeenCalledTimes(firstWriteFails ? 2 : 1)
      expect(f.provider).toHaveBeenCalledExactlyOnceWith(allocated.id)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'keeps an unresolved %s claim charged after repeated URL write failures',
    async (kind) => {
      const f = fixture(kind)
      f.delegate.update
        .mockRejectedValueOnce(new Error('Persistence unavailable'))
        .mockRejectedValueOnce(new Error('Persistence unavailable'))

      for (let retry = 0; retry < 3; retry++)
        await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.delegate.update).toHaveBeenCalledTimes(2)
      expect(f.provider).toHaveBeenCalledOnce()
      expect([...f.records.values()][0].uploadUrl).toBeNull()
      expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
      if (kind === 'video_upload')
        expect([...f.allocations.values()][0].uploadProviderId).toBe(
          'mux-upload-id'
        )
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.input.input.idempotencyKey = 'second'
      await f.allocate()
      f.context.input.input.idempotencyKey = 'third'
      await expect(f.allocate()).rejects.toMatchObject({
        extensions: { code: 'LIMIT_EXCEEDED' }
      })
      expect(f.provider).toHaveBeenCalledTimes(2)
    }
  )

  it.each(
    (['image_upload', 'video_upload'] as const).flatMap((kind) =>
      (
        [
          'deleted',
          'owner',
          'team',
          'connection',
          'journey',
          'payload'
        ] as const
      ).map((change) => ({ kind, change }))
    )
  )(
    'withholds the $kind result when its asset changes after a failed write: $change',
    async ({ kind, change }) => {
      const f = fixture(kind)
      f.delegate.update.mockImplementationOnce(({ where }) => {
        const record = f.records.get(where.id!)!
        if (change === 'deleted') f.records.delete(where.id!)
        else if (change === 'owner') record.userId = 'other'
        else if (change === 'team') record.teamId = 'other'
        else {
          const binding = record.mcpUpload as Record<string, unknown>
          binding[
            change === 'connection'
              ? 'connectionId'
              : change === 'journey'
                ? 'journeyId'
                : 'payloadHash'
          ] = 'other'
        }
        throw new Error('URL write failed')
      })

      await expect(f.allocate()).rejects.toThrow()

      expect(f.delegate.update).toHaveBeenCalledOnce()
      expect(f.provider).toHaveBeenCalledOnce()
      expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
      if (change === 'deleted') expect(f.records.size).toBe(0)
      else expect([...f.records.values()][0].uploadUrl).toBeNull()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'keeps the %s result write behind the source guard after provider success',
    async (kind) => {
      const f = fixture(kind)
      const provider = f.provider.getMockImplementation()!
      f.provider.mockImplementationOnce(async (id) => {
        f.lockSource()
        return provider(id)
      })

      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')

      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.delegate.update).not.toHaveBeenCalled()
      expect([...f.allocations.values()][0].uploadTerminal).toBeNull()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'checks the originating creator and binding before replaying %s',
    async (kind) => {
      const f = fixture(kind),
        allocated = await f.allocate()
      const record = f.records.get(allocated.id)!
      for (const patch of [
        { userId: 'other' },
        { teamId: 'other' },
        { mcpUpload: { connectionId: 'other', journeyId: 'journey' } },
        { mcpUpload: { connectionId: 'connection', journeyId: 'other' } }
      ]) {
        const original = { ...record }
        Object.assign(record, patch)
        await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
        Object.assign(record, original)
      }
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'rejects a status request at the %s allocation interface',
    async (kind) => {
      const f = fixture(kind)
      f.context.input = readRequest.parse({
        tool: 'journey_media_status',
        input: {
          kind,
          journeyId: 'journey',
          jobId: 'd88b28b3-4464-4a6a-a2fc-e6ecbe34a61c'
        }
      })
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.provider).not.toHaveBeenCalled()
      expect(f.records.size).toBe(0)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'rejects the wrong provider kind at the %s allocation interface',
    async (kind) => {
      const f = fixture(kind)
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.input.input.kind =
        kind === 'image_upload' ? 'video_upload' : 'image_upload'
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.provider).not.toHaveBeenCalled()
      expect(f.records.size).toBe(0)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'releases positively undispatched %s reservations while retaining their claims',
    async (kind) => {
      const f = fixture(kind)
      if (f.context.input.tool !== 'journey_media_start')
        throw new Error('Wrong fixture')
      f.context.allocate = vi.fn(async () => {
        throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      })
      for (const key of ['first-fenced', 'second-fenced']) {
        f.context.input.input.idempotencyKey = key
        await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      }
      expect(f.provider).not.toHaveBeenCalled()
      expect(
        [...f.allocations.values()].map((row) => row.uploadTerminal)
      ).toEqual(['executor:undispatched', 'executor:undispatched'])
      f.context.allocate = (operation) => operation()
      f.context.input.input.idempotencyKey = 'fresh'
      await expect(f.allocate()).resolves.toBeDefined()
      f.context.input.input.idempotencyKey = 'first-fenced'
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.allocations.size).toBe(3)
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'preserves terminal legacy %s evidence on exact adoption',
    async (kind) => {
      const f = fixture(kind),
        record = await f.allocate(),
        original = [...f.allocations.values()][0]
      const legacy = mockLegacyUploads(prismaMock)
      legacy.set(JSON.stringify([kind, record.id]), {
        kind,
        id: record.id,
        userId: 'alice',
        teamId: 'team',
        mcpUpload: {
          connectionId: original.connectionId,
          journeyId: original.journeyId,
          payloadHash: original.payloadHash
        },
        uploadProviderId: original.uploadProviderId,
        uploadAssetId: original.uploadAssetId,
        uploadTerminal:
          kind === 'image_upload' ? 'cloudflare:ready' : 'mux_asset:ready',
        uploadObservedAt: new Date(),
        uploadNextObservationAt: null
      })
      f.allocations.clear()
      await expect(f.allocate()).resolves.toMatchObject({ id: record.id })
      expect([...f.allocations.values()][0]).toMatchObject({
        resourceId: record.id,
        uploadTerminal:
          kind === 'image_upload' ? 'cloudflare:ready' : 'mux_asset:ready',
        payloadHash: original.payloadHash
      })
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it('releases an allocation fenced by the post-reservation authority check', async () => {
    const f = fixture()
    let checks = 0
    f.context.check = vi.fn(async () => {
      if (++checks === 3) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
    })
    await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect([...f.allocations.values()][0].uploadTerminal).toBe(
      'executor:undispatched'
    )
    expect(f.provider).not.toHaveBeenCalled()
  })

  it('keeps capacity independent for different users', async () => {
    const f = fixture()
    await f.allocate()
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    f.context.input.input.idempotencyKey = 'second'
    await f.allocate()
    f.context.userId = 'bob'
    f.context.connectionId = 'bob-connection'
    f.context.input.input.idempotencyKey = 'third'
    await expect(f.allocate()).resolves.toMatchObject({ userId: 'bob' })
    expect(f.allocations.size).toBe(3)
  })

  it('allows a fresh file after controlled terminal evidence releases capacity', async () => {
    const f = fixture('video_upload')
    await f.allocate()
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    f.context.input.input.idempotencyKey = 'second'
    await f.allocate()
    f.context.input.input.idempotencyKey = 'third'
    await expect(f.allocate()).rejects.toMatchObject({
      extensions: { code: 'LIMIT_EXCEEDED' }
    })
    for (const allocation of f.allocations.values())
      allocation.uploadTerminal = 'mux_asset:errored'
    expect(
      [...f.allocations.values()].every(
        (allocation) => allocation.uploadTerminal === 'mux_asset:errored'
      )
    ).toBe(true)
    await expect(f.allocate()).resolves.toBeDefined()
    expect(f.provider).toHaveBeenCalledTimes(3)
  })

  it('masks file capacity when current authorization is withdrawn', async () => {
    const f = fixture()
    await f.allocate()
    if (f.context.input.tool !== 'journey_media_start')
      throw new Error('Wrong fixture')
    f.context.input.input.idempotencyKey = 'second'
    await f.allocate()
    f.context.input.input.idempotencyKey = 'third'
    let checks = 0
    f.context.check = vi.fn(async () => {
      checks++
      if (checks === 3) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
    })
    await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect(f.provider).toHaveBeenCalledTimes(2)
  })
})
