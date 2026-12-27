import { randomUUID } from 'node:crypto'

import { GraphQLError } from 'graphql'

import type { McpMediaExecution } from '@core/prisma/media/client'
import {
  Prisma,
  configureMediaWriteGuard,
  mediaTransactionScope
} from '@core/prisma/media/client'
import { postJson, readRequest } from '@core/yoga/mcp/readContract'

import { journeysPrismaMock } from '../../test/journeysPrismaMock'
import { mockMediaAllocations } from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'
import { getUpload, getVideo } from '../schema/mux/video/service'

import { mediaExecutorStopped } from './mcpMediaExecutor'
import {
  type McpUploadContext,
  allocateMcpImageUpload,
  allocateMcpVideoUpload,
  reserveMcpUpload
} from './mcpMediaUpload'
import { createUploadExecutor } from './mcpMediaUploadExecution'
import {
  createUploadLifecycle,
  uploadObserver
} from './mcpMediaUploadLifecycle'

vi.mock('../schema/mux/video/service', () => ({
  getUpload: vi.fn(),
  getVideo: vi.fn()
}))

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))
vi.mock('./mcpMediaExecutor', () => ({
  mediaExecutorIdentity: () => Promise.resolve({ controlled: true }),
  mediaExecutorStopped: vi.fn(() => Promise.resolve(false))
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
  const receipts = new Map<string, McpMediaExecution>()
  const permits = new Map<string, string>()
  let revoked = false
  const beforeAccept = vi.fn()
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
      const record = { uploadUrl: null, ...data }
      records.set(id, record)
      return Promise.resolve(record) as never
    })
    delegate.update.mockImplementation(({ where, data }) => {
      const record = records.get(where.id!)!
      Object.assign(record, data)
      return Promise.resolve(record) as never
    })
  }
  prismaMock.mcpMediaExecution.create.mockImplementation(({ data }) => {
    const receipt = {
      createdAt: new Date(),
      reportedAt: null,
      ...data
    } as McpMediaExecution
    receipts.set(receipt.id, receipt)
    return Promise.resolve(receipt) as never
  })
  prismaMock.mcpMediaExecution.findUniqueOrThrow.mockImplementation(
    ({ where }) => Promise.resolve(receipts.get(where.id!)) as never
  )
  prismaMock.mcpMediaExecution.findMany.mockImplementation(
    () =>
      Promise.resolve(
        [...receipts.values()].filter((receipt) => !receipt.reportedAt)
      ) as never
  )
  prismaMock.mcpMediaExecution.update.mockImplementation(({ where, data }) => {
    const receipt = receipts.get(where.id!)!
    Object.assign(receipt, data)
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
  vi.mocked(postJson).mockImplementation(async (url, body) => {
    const input = body as { permitId: string }
    if (url.endsWith('/prepare')) {
      const permitId = randomUUID()
      permits.set(permitId, 'prepared')
      return { permitId, grantVersion: 1 }
    }
    if (url.endsWith('/accept')) {
      beforeAccept()
      if (revoked) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      permits.set(input.permitId, 'accepted')
      return { accepted: true }
    }
    if (url.endsWith('/settle')) {
      permits.set(input.permitId, 'settled')
      return { settled: true }
    }
    throw new Error('Unexpected authority operation')
  })
  const executor = createUploadExecutor(
    {
      authorityUrl: 'https://authority.example',
      authoritySecret: 'controlled-authority-secret'
    },
    prismaMock
  )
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
    allocate: (operation) => executor.run(context, operation)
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
    receipts,
    permits,
    executor,
    delegate,
    beforeAccept,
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
    vi.mocked(mediaExecutorStopped).mockResolvedValue(false)
  })

  afterEach(() => vi.useRealTimers())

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
    expect([...f.permits.values()]).toEqual(['settled'])
    expect([...f.receipts.values()][0].status).toBe('upload_settled')
    expect(prismaMock.mcpMediaJob.create).not.toHaveBeenCalled()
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
      expect([...f.permits.values()]).toEqual(['settled'])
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
      expect([...f.permits.values()]).toEqual(['settled'])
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
    'denies %s withdrawal before acceptance without provider work',
    async (kind) => {
      const f = fixture(kind)
      f.beforeAccept.mockImplementation(f.revoke)
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.provider).not.toHaveBeenCalled()
      expect([...f.receipts.values()][0].status).toBe('upload_fenced')
      expect([...f.permits.values()]).toEqual(['settled'])
      f.restore()
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'drains accepted %s work after withdrawal and withholds protected output',
    async (kind) => {
      const f = fixture(kind),
        entered = deferred(),
        release = deferred()
      const response = {
        id:
          kind === 'image_upload'
            ? 'mcp-d88b28b3-4464-4a6a-a2fc-e6ecbe34a61c'
            : 'mux-upload-id',
        uploadURL: 'https://provider.example/controlled-image',
        uploadUrl: 'https://provider.example/controlled-video'
      }
      f.provider.mockImplementationOnce(async () => {
        entered.resolve()
        await release.promise
        return response
      })
      const pending = f.allocate()
      await entered.promise
      f.revoke()
      vi.setSystemTime(new Date('2026-12-19T00:00:00Z'))
      await f.executor.recover()
      expect([...f.permits.values()]).toEqual(['accepted'])
      expect([...f.receipts.values()][0].status).toBe('upload_sending')
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      release.resolve()
      await expect(pending).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect([...f.records.values()][0].uploadUrl).toBeTruthy()
      expect([...f.permits.values()]).toEqual(['settled'])
      f.restore()
      expect(await f.allocate()).toMatchObject({
        id: expect.any(String),
        uploadUrl: expect.any(String)
      })
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'fences a positively stopped %s executor without repeating uncertain provider work',
    async (kind) => {
      const f = fixture(kind)
      f.provider.mockImplementationOnce(async () => {
        prismaMock.mcpMediaExecution.updateMany.mockRejectedValueOnce(
          new Error('Journal unavailable at executor completion')
        )
        throw new Error('DEPENDENCY_UNAVAILABLE')
      })
      await expect(f.allocate()).rejects.toThrow(
        'Journal unavailable at executor completion'
      )
      await f.executor.recover()
      expect([...f.permits.values()]).toEqual(['accepted'])
      vi.mocked(mediaExecutorStopped).mockResolvedValue(true)
      await f.executor.recover()
      expect([...f.receipts.values()][0].status).toBe('upload_fenced')
      expect([...f.permits.values()]).toEqual(['settled'])
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).toHaveBeenCalledOnce()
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
    'keeps the %s permit accepted until persistence completes',
    async (kind) => {
      const f = fixture(kind),
        entered = deferred(),
        release = deferred()
      f.delegate.update.mockImplementationOnce(({ where, data }) => {
        entered.resolve()
        return release.promise.then(() => {
          const record = f.records.get(where.id!)!
          Object.assign(record, data)
          return record
        }) as never
      })
      const pending = f.allocate()
      await entered.promise
      expect([...f.permits.values()]).toEqual(['accepted'])
      release.resolve()
      await pending
      expect([...f.permits.values()]).toEqual(['settled'])
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'denies %s before reserving when current permission is withdrawn',
    async (kind) => {
      const f = fixture(kind)
      f.revoke()
      await expect(f.allocate()).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(f.records.size).toBe(0)
      expect(f.permits.size).toBe(0)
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
    'retains the %s reservation after a failed persistence response',
    async (kind) => {
      const f = fixture(kind)
      f.delegate.update.mockRejectedValueOnce(
        new Error('DEPENDENCY_UNAVAILABLE')
      )
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).toHaveBeenCalledOnce()
      expect(f.records.size).toBe(1)
      expect([...f.permits.values()]).toEqual(['settled'])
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

  it.each(['image_upload', 'video_upload'] as const)(
    'reconciles %s without client polling or an ordinary record',
    async (kind) => {
      const f = fixture(kind)
      const record = await f.allocate()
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
      await expect(f.allocate()).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
      expect(f.provider).toHaveBeenCalledOnce()
    }
  )

  it('retains ambiguous capacity and observes late success on the original identity', async () => {
    const f = fixture()
    const record = await f.allocate()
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
    expect(f.provider).toHaveBeenCalledOnce()
  })

  it('leases provider observation across replicas outside the user transaction', async () => {
    const f = fixture('video_upload')
    await f.allocate()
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
    await f.allocate()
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

  it.each(['errored', 'cancelled', 'timed_out'] as const)(
    'releases only provider-confirmed Mux %s',
    async (status) => {
      const f = fixture('video_upload')
      await f.allocate()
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
    await f.allocate()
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
      await f.allocate()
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
    const image = await f.allocate()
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
    const image = await f.allocate()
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

  it('confirms a Mux processing failure and allows a fresh file after releasing capacity', async () => {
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
    vi.mocked(getUpload).mockResolvedValue({
      id: 'mux-upload-id',
      status: 'asset_created',
      asset_id: 'failed-asset'
    } as never)
    vi.mocked(getVideo).mockResolvedValue({
      id: 'failed-asset',
      status: 'errored'
    } as never)
    await createUploadLifecycle(prismaMock, uploadObserver({})).recover()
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

  it('bounds each worker observation batch and progresses beyond unresolved claims', async () => {
    const f = fixture()
    for (let index = 0; index < 12; index++) {
      f.context.userId = 'synthetic-user-' + index
      f.context.connectionId = 'synthetic-connection-' + index
      await f.allocate()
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
})
