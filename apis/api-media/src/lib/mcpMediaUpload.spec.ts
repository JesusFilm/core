import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { z } from 'zod'

import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import { mediaUploadOperation } from '@core/yoga/mcp/mediaUploadContract'
import {
  type ReadRequest,
  fingerprint,
  postJson,
  readRequest,
  signEnvelope
} from '@core/yoga/mcp/readContract'

import { journeysPrismaMock } from '../../test/journeysPrismaMock'
import { mockMediaAllocations } from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import {
  type McpUploadContext,
  createUploadContext,
  reserveMcpUpload
} from './mcpMediaUpload'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  issuer: 'http://127.0.0.1:4011',
  audience: 'http://127.0.0.1:4000/mcp/reads',
  environment: 'local',
  publicKey: keys.publicKey.export({ format: 'jwk' }),
  authorityUrl: 'http://127.0.0.1:4011',
  authoritySecret: 'controlled-media-authority-32-characters'
}
const file = {
  name: 'one.png',
  mime: 'image/png',
  size: 100,
  sha256: 'a'.repeat(64)
}
const start = (kind: 'image_upload' | 'video_upload' = 'image_upload') =>
  readRequest.parse({
    tool: 'journey_media_start',
    input: {
      journeyId: 'journey',
      kind,
      idempotencyKey: 'one',
      file:
        kind === 'image_upload'
          ? file
          : { ...file, name: 'one.mp4', mime: 'video/mp4' }
    }
  })

function fixture() {
  const allocations = mockMediaAllocations(prismaMock)
  vi.mocked(postJson).mockResolvedValue({ allowed: true })
  journeysPrismaMock.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: new Date()
  } as never)
  journeysPrismaMock.journey.findFirst.mockResolvedValue({
    teamId: 'team'
  } as never)
  journeysPrismaMock.journey.findUnique.mockResolvedValue({
    teamId: 'team',
    team: { userTeams: [{ id: 'membership' }] }
  } as never)
  const images = new Map<string, Record<string, unknown>>(),
    videos = new Map<string, Record<string, unknown>>()
  for (const [delegate, records] of [
    [prismaMock.cloudflareImage, images],
    [prismaMock.muxVideo, videos]
  ] as const) {
    delegate.findUnique.mockImplementation(
      (args) => Promise.resolve(records.get(args.where.id!) ?? null) as never
    )
    delegate.create.mockImplementation((args) => {
      const record = { uploadUrl: null, ...args.data }
      records.set(record.id as string, record)
      return Promise.resolve(record) as never
    })
  }
  const execution = {
    run: <T>(_context: McpUploadContext, operation: () => Promise<T>) =>
      operation()
  }
  const contextFor = createUploadContext(
    config,
    journeysPrismaMock,
    { imageUploads: true, videoUploads: true },
    execution
  )
  const invoke = async (
    input: ReadRequest,
    overrides: Record<string, unknown> = {},
    stage: 'read' | 'output' = 'read',
    params = mediaUploadOperation(input),
    // Match Gateway propagation when the client supplied no interop credential.
    headers: Record<string, string> = { 'interop-token': '' }
  ) => {
    const credential = signEnvelope(
      {
        ...config,
        ...dynamicPolicy,
        purpose: 'gateway-dynamic-read-v1',
        executorId: randomUUID(),
        subject: 'alice',
        clientId: 'client',
        connectionId: 'connection',
        grantVersion: 1,
        journeyIds: ['journey'],
        mode: 'edit',
        requestId: randomUUID(),
        requestHash: fingerprint(input),
        expiresAt: Date.now() + 60000,
        consentExpiresAt: Date.now() + 60000,
        consentHistoryGeneration: 0,
        scope: 'journeys:edit',
        ...overrides
      },
      keys.privateKey.export({ format: 'jwk' })
    )
    const header = Buffer.from(
      JSON.stringify({
        credential,
        permitId: randomUUID(),
        request: input,
        stage
      })
    ).toString('base64url')
    return (await contextFor(
      new Request('http://media/graphql', {
        headers: { 'x-mcp-media': header, ...headers }
      }),
      params
    ))!
  }
  return { invoke, images, videos, contextFor, execution, allocations }
}

describe('file upload authorization and ordinary record reservations', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['interop-token', 'authorization'])(
    'rejects mixed %s credentials before authority verification',
    async (header) => {
      const f = fixture(),
        input = start()
      await expect(
        f.invoke(input, {}, 'read', mediaUploadOperation(input), {
          [header]: 'controlled-credential'
        })
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(postJson).not.toHaveBeenCalled()
      expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'reserves an ordinary %s record and reuses it despite JSON property order',
    async (kind) => {
      const f = fixture(),
        input = start(kind)
      const context = await f.invoke(input)
      const { id, created } = await reserveMcpUpload(context)
      expect(created).toBe(true)
      expect(z.string().uuid().safeParse(id).success).toBe(
        kind === 'video_upload'
      )
      const record = (kind === 'image_upload' ? f.images : f.videos).get(id)!
      expect(record).toMatchObject({
        userId: 'alice',
        teamId: 'team',
        mcpUpload: { connectionId: 'connection', journeyId: 'journey' }
      })
      record.uploadUrl = 'https://provider.example/controlled'
      const binding = record.mcpUpload as Record<string, unknown>
      record.mcpUpload = {
        payloadHash: binding.payloadHash,
        journeyId: binding.journeyId,
        connectionId: binding.connectionId
      }
      expect(
        await reserveMcpUpload(await f.invoke(input, {}, 'output'))
      ).toEqual({ id, created: false })
      expect(
        kind === 'image_upload'
          ? prismaMock.cloudflareImage.create
          : prismaMock.muxVideo.create
      ).toHaveBeenCalledTimes(1)
      expect(prismaMock.mcpMediaJob.create).not.toHaveBeenCalled()
    }
  )

  it('preserves personal ownership for a journey editor outside the team', async () => {
    const f = fixture()
    journeysPrismaMock.journey.findUnique.mockResolvedValue({
      teamId: 'team',
      team: { userTeams: [] }
    } as never)
    const reserved = await reserveMcpUpload(await f.invoke(start()))
    expect(f.images.get(reserved.id)?.teamId).toBeNull()
  })

  it('does not reserve a second record after an uncertain allocation or a changed payload', async () => {
    const f = fixture(),
      input = start()
    await reserveMcpUpload(await f.invoke(input))
    await expect(reserveMcpUpload(await f.invoke(input))).rejects.toThrow(
      'DEPENDENCY_UNAVAILABLE'
    )
    if (input.tool !== 'journey_media_start') throw new Error('Wrong fixture')
    if (input.input.kind === 'image_generation' || !input.input.file)
      throw new Error('Wrong file fixture')
    input.input.file.sha256 = 'b'.repeat(64)
    await expect(reserveMcpUpload(await f.invoke(input))).rejects.toThrow(
      'IDEMPOTENCY_KEY_REUSED'
    )
    expect(prismaMock.cloudflareImage.create).toHaveBeenCalledTimes(1)
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'checks the new journey grant before reporting a reused %s key across teams',
    async (kind) => {
      const f = fixture()
      await reserveMcpUpload(await f.invoke(start(kind)))
      const input = start(kind)
      if (input.tool !== 'journey_media_start') throw new Error('Wrong fixture')
      input.input.journeyId = 'another-journey'
      prismaMock.mcpMediaAllocation.createMany.mockClear()
      await expect(f.invoke(input)).rejects.toThrow(
        'ACCESS_DENIED_OR_NOT_FOUND'
      )
      expect(prismaMock.mcpMediaAllocation.createMany).not.toHaveBeenCalled()
      journeysPrismaMock.journey.findFirst.mockResolvedValue({
        teamId: 'another-team'
      } as never)
      const authorized = await f.invoke(input, {
        journeyIds: ['another-journey']
      })
      await expect(reserveMcpUpload(authorized)).rejects.toThrow(
        'IDEMPOTENCY_KEY_REUSED'
      )
      expect(f.allocations.size).toBe(1)
      expect(f.images.size + f.videos.size).toBe(1)
    }
  )

  it.each([
    'view',
    'expired',
    'wrong-journey',
    'revoked',
    'ineligible',
    'disabled'
  ] as const)('rejects %s before creating a record', async (denial) => {
    const f = fixture()
    const overrides =
      denial === 'view'
        ? { mode: 'view', scope: 'journeys:read' }
        : denial === 'expired'
          ? { expiresAt: Date.now() - 1000 }
          : denial === 'wrong-journey'
            ? { journeyIds: ['other'] }
            : {}
    if (denial === 'revoked')
      vi.mocked(postJson).mockRejectedValue(
        new Error('ACCESS_DENIED_OR_NOT_FOUND')
      )
    if (denial === 'ineligible')
      journeysPrismaMock.journeyProfile.findUnique.mockResolvedValue(null)
    if (denial === 'disabled')
      journeysPrismaMock.journey.findFirst.mockResolvedValue(null)
    await expect(f.invoke(start(), overrides)).rejects.toThrow()
    expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'requires the originating owner, team, journey and connection before protected %s status',
    async (kind) => {
      const f = fixture(),
        reserved = await reserveMcpUpload(await f.invoke(start(kind)))
      const record = (kind === 'image_upload' ? f.images : f.videos).get(
        reserved.id
      )!
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', kind, jobId: reserved.id }
      })
      expect(await f.invoke(request)).toMatchObject({
        userId: 'alice',
        connectionId: 'connection'
      })
      for (const patch of [
        { userId: 'other' },
        { teamId: 'other' },
        { mcpUpload: { connectionId: 'other', journeyId: 'journey' } },
        { mcpUpload: { connectionId: 'connection', journeyId: 'other' } }
      ]) {
        const original = { ...record }
        Object.assign(record, patch)
        await expect(f.invoke(request)).rejects.toThrow(
          'ACCESS_DENIED_OR_NOT_FOUND'
        )
        Object.assign(record, original)
      }
    }
  )

  it('requires the original image owner, journey, connection and live edit grant before accepting a failure report', async () => {
    const f = fixture()
    const { id } = await reserveMcpUpload(await f.invoke(start()))
    const record = f.images.get(id)!
    const report = readRequest.parse({
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
    })
    expect(await f.invoke(report)).toMatchObject({
      userId: 'alice',
      connectionId: 'connection'
    })
    for (const patch of [
      { userId: 'other' },
      { teamId: 'other' },
      { mcpUpload: { connectionId: 'other', journeyId: 'journey' } },
      { mcpUpload: { connectionId: 'connection', journeyId: 'other' } },
      { mcpUpload: null }
    ]) {
      const original = { ...record }
      Object.assign(record, patch)
      await expect(f.invoke(report)).rejects.toThrow(
        'ACCESS_DENIED_OR_NOT_FOUND'
      )
      Object.assign(record, original)
    }
    for (const overrides of [
      { mode: 'view', scope: 'journeys:read' },
      { subject: 'other' },
      { connectionId: 'other' },
      { journeyIds: ['other'] },
      { expiresAt: Date.now() - 1000 }
    ])
      await expect(f.invoke(report, overrides)).rejects.toThrow()
    const video = await reserveMcpUpload(
      await f.invoke(start('video_upload'), { connectionId: 'another' })
    )
    await expect(
      f.invoke(
        readRequest.parse({
          ...report,
          input: { ...report.input, jobId: video.id }
        })
      )
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    vi.mocked(postJson).mockRejectedValue(
      new Error('ACCESS_DENIED_OR_NOT_FOUND')
    )
    await expect(f.invoke(report)).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
  })

  it.each([400, 408, 413, 500])(
    'rejects unsupported reported HTTP %s in the closed input contract',
    (httpStatus) => {
      expect(
        readRequest.safeParse({
          tool: 'journey_media_report_failure',
          input: {
            journeyId: 'journey',
            jobId: 'mcp-11111111-1111-4111-8111-111111111111',
            httpStatus
          }
        }).success
      ).toBe(false)
    }
  )

  it('checks protected output again after authority withdrawal', async () => {
    const f = fixture(),
      input = start()
    const reserved = await reserveMcpUpload(await f.invoke(input))
    f.images.get(reserved.id)!.uploadUrl = 'https://provider.example/controlled'
    vi.mocked(postJson).mockRejectedValue(
      new Error('ACCESS_DENIED_OR_NOT_FOUND')
    )
    await expect(f.invoke(input, {}, 'output')).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
  })

  it('accepts only required federation identity fields and rejects added operations or arguments', async () => {
    const f = fixture(),
      input = start('video_upload')
    const allowed = mediaUploadOperation(input)
    expect(
      await f.invoke(input, {}, 'read', {
        ...allowed,
        query:
          'mutation McpVideoUpload($journeyId:ID!,$name:String!){__typename createMuxVideoUploadByFile(journeyId:$journeyId,name:$name,userGenerated:true,downloadable:false,maxResolution:fhd){__typename id primaryLanguageId uploadUrl}}'
      })
    ).toBeDefined()
    for (const query of [
      'mutation { deleteCloudflareImage(id: "foreign") }',
      'mutation { createMuxVideoUploadByFile(journeyId: "other", name: "one.mp4") { id uploadUrl } }',
      'mutation { createMuxVideoUploadByFile(journeyId: "journey", name: "one.mp4", userGenerated:true, downloadable:false,maxResolution:fhd) { id uploadUrl userId } }'
    ])
      await expect(
        f.invoke(input, {}, 'read', { ...allowed, query })
      ).rejects.toThrow()
  })
})
