import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  createGatewayRuntime,
  useCustomFetch,
  useHmacSignatureValidation
} from '@graphql-hive/gateway'
import { initContextCache } from '@pothos/core'
import { createYoga } from 'graphql-yoga'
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

import { useMcpReads } from '../../../api-gateway/src/mcpReads'
import { journeysPrismaMock } from '../../test/journeysPrismaMock'
import { prismaMock } from '../../test/prismaMock'
import { schema } from '../schema'
import type { Context } from '../schema/builder'
import { createImageByDirectUpload } from '../schema/cloudflare/image/service'
import {
  createVideoByDirectUpload,
  getUpload,
  getVideo
} from '../schema/mux/video/service'

import { cloudflareUploadProvider } from './mcpImageProvider'
import { createUploadContext } from './mcpMediaUpload'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))
vi.mock('../schema/cloudflare/image/service', async (original) => ({
  ...(await original<typeof import('../schema/cloudflare/image/service')>()),
  createImageByDirectUpload: vi.fn()
}))
vi.mock('../schema/mux/video/service', async (original) => ({
  ...(await original<typeof import('../schema/mux/video/service')>()),
  createVideoByDirectUpload: vi.fn(),
  getUpload: vi.fn(),
  getVideo: vi.fn()
}))
vi.mock('./mcpImageProvider', () => ({ cloudflareUploadProvider: vi.fn() }))
vi.mock('../workers/processImageBlurhash/queue', () => ({
  queue: { add: vi.fn() }
}))

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const trust = {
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
function credential(
  request: ReadRequest,
  overrides: Record<string, unknown> = {}
) {
  return signEnvelope(
    {
      ...trust,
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
      requestHash: fingerprint(request),
      expiresAt: Date.now() + 60000,
      consentExpiresAt: Date.now() + 60000,
      consentHistoryGeneration: 0,
      scope: 'journeys:edit',
      ...overrides
    },
    keys.privateKey.export({ format: 'jwk' })
  )
}

function fixture() {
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
  const images = new Map<string, Record<string, unknown>>()
  const videos = new Map<string, Record<string, unknown>>()
  for (const [delegate, records] of [
    [prismaMock.cloudflareImage, images],
    [prismaMock.muxVideo, videos]
  ] as const) {
    delegate.findUnique.mockImplementation(
      (args) => Promise.resolve(records.get(args.where.id!) ?? null) as never
    )
    delegate.findUniqueOrThrow.mockImplementation(
      (args) => Promise.resolve(records.get(args.where.id!)) as never
    )
    delegate.findFirstOrThrow.mockImplementation(
      (args) => Promise.resolve(records.get(args?.where?.id as string)) as never
    )
    delegate.create.mockImplementation((args) => {
      const row = {
        uploaded: false,
        readyToStream: false,
        playbackId: null,
        assetId: null,
        duration: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...args.data
      }
      records.set(row.id as string, row)
      return Promise.resolve(row) as never
    })
    delegate.update.mockImplementation((args) => {
      const row = records.get(args.where.id!)!
      Object.assign(row, args.data)
      return Promise.resolve(row) as never
    })
  }
  vi.mocked(createImageByDirectUpload).mockImplementation(async (id) => {
    if (!id || z.string().uuid().safeParse(id).success)
      throw new Error('Cloudflare forbids UUID custom IDs')
    return {
      id,
      uploadURL: 'https://upload.imagedelivery.net/controlled-capability'
    }
  })
  vi.mocked(createVideoByDirectUpload).mockResolvedValue({
    id: 'upload',
    uploadUrl: 'https://storage.googleapis.com/controlled-capability'
  })
  const imageStatus = vi.fn().mockResolvedValue('processing')
  vi.mocked(cloudflareUploadProvider).mockReturnValue({
    status: imageStatus
  } as never)
  vi.mocked(getUpload).mockResolvedValue({ status: 'waiting' } as never)
  vi.mocked(getVideo).mockResolvedValue({ status: 'preparing' } as never)
  const uploadContext = createUploadContext(trust, journeysPrismaMock, {
    imageUploads: true,
    videoUploads: true
  })
  const hmac = 'controlled-gateway-hmac-secret-32-characters'
  const media = createYoga<Record<string, unknown>, Context>({
    schema,
    graphqlEndpoint: '/graphql',
    logging: false,
    maskedErrors: false,
    plugins: [useHmacSignatureValidation({ secret: hmac })],
    context: async ({ request, params }) => {
      const mcpUpload = await uploadContext(request, params)
      if (!mcpUpload) throw new Error('Missing restricted context')
      return {
        ...initContextCache(),
        type: 'authenticated',
        user: { id: mcpUpload.userId, firstName: '', emailVerified: true },
        currentRoles: [],
        mcpUpload
      }
    }
  })
  const subgraphCalls: Array<{ headers: Headers; body: string }> = []
  const gateway = createGatewayRuntime({
    supergraph: readFileSync(
      new URL('../../../api-gateway/schema.graphql', import.meta.url),
      'utf8'
    ),
    graphqlEndpoint: '/',
    logging: false,
    maskedErrors: false,
    hmacSignature: { secret: hmac },
    propagateHeaders: {
      fromClientToSubgraphs: ({ request, subgraphName }) =>
        subgraphName === 'api-media'
          ? { 'x-mcp-media': request.headers.get('x-mcp-media') ?? '' }
          : {}
    },
    plugins: () => [
      useMcpReads({
        ...trust,
        ownerUrl: 'http://journeys/mcp/reads',
        internalSecret: 'controlled-owner-secret-32-characters'
      }),
      useCustomFetch(async (_url, init) => {
        subgraphCalls.push({
          headers: new Headers(init?.headers),
          body: String(init?.body)
        })
        return media.fetch(
          new Request('http://media/graphql', init as RequestInit)
        )
      })
    ]
  })
  const invoke = async (
    request: ReadRequest,
    overrides: Record<string, unknown> = {},
    stage: 'read' | 'output' = 'read'
  ) => {
    const response = await gateway.fetch(
      new Request('http://gateway/mcp/media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `MCP ${credential(request, overrides)}`
        },
        body: JSON.stringify({ request, permitId: randomUUID(), stage })
      })
    )
    return {
      response,
      value: (await response.json()) as {
        data?: Record<string, unknown>
        errors?: unknown[]
      }
    }
  }
  return {
    invoke,
    images,
    videos,
    imageStatus,
    subgraphCalls,
    uploadContext,
    dispose: async () => {
      await gateway.dispose()
      await media.dispose()
    }
  }
}

describe('restricted uploads through ordinary Gateway and Media GraphQL', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['image_upload', 'video_upload'] as const)(
    'allocates %s once into an ordinary Media record through federation',
    async (kind) => {
      const f = fixture()
      try {
        const input = start(kind)
        const { value } = await f.invoke(input)
        expect(value.errors).toBeUndefined()
        const operation = mediaUploadOperation(input)
        const asset = value.data?.[operation.field] as {
          id: string
          uploadUrl: string
        }
        expect(asset).toMatchObject({
          id: expect.any(String),
          uploadUrl: expect.stringMatching(/^https:/)
        })
        expect(
          (kind === 'image_upload' ? f.images : f.videos).get(asset.id)
        ).toMatchObject({
          userId: 'alice',
          teamId: 'team',
          mcpUpload: { connectionId: 'connection', journeyId: 'journey' }
        })
        const record = (kind === 'image_upload' ? f.images : f.videos).get(
          asset.id
        )!
        const binding = record.mcpUpload as Record<string, unknown>
        record.mcpUpload = {
          payloadHash: binding.payloadHash,
          journeyId: binding.journeyId,
          connectionId: binding.connectionId
        }
        expect(
          (await f.invoke(input, {}, 'output')).value.errors
        ).toBeUndefined()
        expect(
          kind === 'image_upload'
            ? createImageByDirectUpload
            : createVideoByDirectUpload
        ).toHaveBeenCalledTimes(1)
        expect(f.subgraphCalls[0].headers.has('authorization')).toBe(false)
        expect(f.subgraphCalls[0].body).toContain('hmac-signature')
        expect(prismaMock.mcpMediaJob.create).not.toHaveBeenCalled()
        expect(journeysPrismaMock.block.update).not.toHaveBeenCalled()
      } finally {
        await f.dispose()
      }
    }
  )

  it('preserves ordinary personal ownership for a journey editor without team membership', async () => {
    const f = fixture()
    try {
      journeysPrismaMock.journey.findUnique.mockResolvedValue({
        teamId: 'team',
        team: { userTeams: [] }
      } as never)
      const { value } = await f.invoke(start())
      expect(value.errors).toBeUndefined()
      const id = (value.data?.createCloudflareUploadByFile as { id: string }).id
      expect(f.images.get(id)?.teamId).toBeNull()
      f.imageStatus.mockResolvedValue('ready')
      const status = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind: 'image_upload' }
      })
      expect((await f.invoke(status)).value).toMatchObject({
        data: { cloudflareUploadComplete: true }
      })
    } finally {
      await f.dispose()
    }
  })

  it('does not repeat provider allocation after an uncertain response or expose a capability after revocation', async () => {
    const f = fixture()
    try {
      vi.mocked(createImageByDirectUpload).mockRejectedValueOnce(
        new Error('controlled lost response')
      )
      expect((await f.invoke(start())).value.errors).toBeDefined()
      expect((await f.invoke(start())).value.errors).toBeDefined()
      expect(createImageByDirectUpload).toHaveBeenCalledTimes(1)
      vi.mocked(postJson).mockRejectedValue(
        new Error('ACCESS_DENIED_OR_NOT_FOUND')
      )
      const { value } = await f.invoke(start(), {}, 'output')
      expect(value.errors).toBeDefined()
      expect(JSON.stringify(value)).not.toContain('controlled-capability')
    } finally {
      await f.dispose()
    }
  })

  it('confirms image bytes with Cloudflare before ordinary completion can make the image attachable', async () => {
    const f = fixture()
    try {
      const allocation = await f.invoke(start())
      const id = (
        allocation.value.data?.createCloudflareUploadByFile as { id: string }
      ).id
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind: 'image_upload' }
      })
      expect((await f.invoke(request)).value).toMatchObject({
        data: { cloudflareUploadComplete: false }
      })
      expect(f.images.get(id)?.uploaded).toBe(false)
      f.imageStatus.mockResolvedValue('ready')
      expect((await f.invoke(request)).value).toMatchObject({
        data: { cloudflareUploadComplete: true }
      })
      expect(f.images.get(id)?.uploaded).toBe(true)
    } finally {
      await f.dispose()
    }
  })

  it('polls the ordinary getMyMuxVideo path through processing and failure to readiness', async () => {
    const f = fixture()
    try {
      const allocation = await f.invoke(start('video_upload'))
      const id = (
        allocation.value.data?.createMuxVideoUploadByFile as { id: string }
      ).id
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind: 'video_upload' }
      })
      expect((await f.invoke(request)).value).toMatchObject({
        data: { getMyMuxVideo: { readyToStream: false } }
      })
      vi.mocked(getUpload).mockResolvedValue({ status: 'errored' } as never)
      expect((await f.invoke(request)).value).toMatchObject({
        errors: [{ extensions: { code: 'MEDIA_UPLOAD_FAILED' } }]
      })
      vi.mocked(getUpload).mockResolvedValue({
        status: 'asset_created',
        asset_id: 'asset'
      } as never)
      vi.mocked(getVideo).mockResolvedValue({
        status: 'ready',
        playback_ids: [{ id: 'playback' }],
        duration: 10
      } as never)
      expect((await f.invoke(request)).value).toMatchObject({
        data: {
          getMyMuxVideo: {
            readyToStream: true,
            playbackId: 'playback',
            duration: 10
          }
        }
      })
    } finally {
      await f.dispose()
    }
  })

  it.each([
    'view',
    'expired',
    'wrong-journey',
    'revoked',
    'ineligible',
    'disabled'
  ] as const)('rejects %s before allocation', async (denial) => {
    const f = fixture()
    try {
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
      const { response, value } = await f.invoke(start(), overrides)
      expect(response.status === 403 || !!value.errors).toBe(true)
      expect(createImageByDirectUpload).not.toHaveBeenCalled()
    } finally {
      await f.dispose()
    }
  })

  it.each(['user', 'team', 'journey', 'connection'] as const)(
    'does not return protected status for a different %s',
    async (owner) => {
      const f = fixture()
      try {
        const allocation = await f.invoke(start())
        const id = (
          allocation.value.data?.createCloudflareUploadByFile as { id: string }
        ).id
        const record = f.images.get(id)!
        if (owner === 'user') record.userId = 'other'
        if (owner === 'team') record.teamId = 'other'
        if (owner === 'journey')
          (record.mcpUpload as Record<string, unknown>).journeyId = 'other'
        if (owner === 'connection')
          (record.mcpUpload as Record<string, unknown>).connectionId = 'other'
        const request = readRequest.parse({
          tool: 'journey_media_status',
          input: { journeyId: 'journey', jobId: id, kind: 'image_upload' }
        })
        const { value } = await f.invoke(request)
        expect(value.errors).toBeDefined()
        expect(f.imageStatus).not.toHaveBeenCalled()
        expect(JSON.stringify(value)).not.toContain('controlled-capability')
      } finally {
        await f.dispose()
      }
    }
  )

  it('rejects added fields and argument overrides before running a resolver', async () => {
    const f = fixture()
    try {
      const input = start()
      const header = Buffer.from(
        JSON.stringify({
          request: input,
          credential: credential(input),
          permitId: randomUUID(),
          stage: 'read'
        })
      ).toString('base64url')
      for (const params of [
        { query: 'mutation { deleteCloudflareImage(id: "foreign") }' },
        {
          query:
            'mutation { createCloudflareUploadByFile(journeyId: "other") { id uploadUrl } }'
        },
        {
          query:
            'mutation { createCloudflareUploadByFile(journeyId: "journey") { id uploadUrl userId } }'
        },
        { query: 'query { getMyCloudflareImage(id: "foreign") { uploadUrl } }' }
      ])
        await expect(
          f.uploadContext(
            new Request('http://media/graphql', {
              headers: { 'x-mcp-media': header }
            }),
            params
          )
        ).rejects.toThrow()
      expect(createImageByDirectUpload).not.toHaveBeenCalled()
    } finally {
      await f.dispose()
    }
  })
})
