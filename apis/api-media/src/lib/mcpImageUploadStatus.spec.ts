import { mockDeep } from 'vitest-mock-extended'

import { prismaMock } from '../../test/prismaMock'

import { mcpImageUploadComplete } from './mcpImageUploadStatus'
import { type McpUploadContext, uploadBindingMatches } from './mcpMediaUpload'

const provider = vi.hoisted(() => ({ status: vi.fn() }))
vi.mock('./mcpImageProvider', () => ({
  cloudflareUploadProvider: () => provider
}))
vi.mock('./mcpMediaUpload', () => ({ uploadBindingMatches: vi.fn() }))

function fixture() {
  const context = mockDeep<McpUploadContext>()
  context.userId = 'owner'
  context.teamId = 'team'
  context.stage = 'read'
  context.input = {
    tool: 'journey_media_report_failure',
    input: { jobId: 'image', httpStatus: 415 }
  } as never
  const image = { id: 'image', teamId: 'team', uploaded: false, mcpUpload: {} }
  prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue(image as never)
  vi.mocked(uploadBindingMatches).mockReturnValue(true)
  provider.status.mockResolvedValue('processing')
  return { context, image }
}

describe('isolated image upload status decisions', () => {
  beforeEach(() => vi.clearAllMocks())

  it('accepts provider readiness without persisting a client failure', async () => {
    const { context } = fixture()
    provider.status.mockResolvedValue('ready')
    await expect(mcpImageUploadComplete(context, 'image', 415)).resolves.toBe(
      true
    )
    expect(prismaMock.cloudflareImage.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'image', userId: 'owner' }
    })
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
    expect(context.check).toHaveBeenCalledTimes(2)
  })

  it('keeps a processing image pending', async () => {
    const { context } = fixture()
    await expect(mcpImageUploadComplete(context, 'image')).resolves.toBe(false)
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
  })

  it('fails closed when provider status is unknown', async () => {
    const { context } = fixture()
    provider.status.mockResolvedValue('unknown')
    await expect(
      mcpImageUploadComplete(context, 'image')
    ).rejects.toMatchObject({ extensions: { code: 'DEPENDENCY_UNAVAILABLE' } })
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
  })

  it.each(['team', 'binding'] as const)(
    'denies a mismatched %s before probing the provider',
    async (mismatch) => {
      const { context, image } = fixture()
      if (mismatch === 'team') image.teamId = 'other'
      else vi.mocked(uploadBindingMatches).mockReturnValue(false)
      await expect(mcpImageUploadComplete(context, 'image')).rejects.toThrow(
        'ACCESS_DENIED_OR_NOT_FOUND'
      )
      expect(provider.status).not.toHaveBeenCalled()
    }
  )

  it.each([400, 422])(
    'rejects unsupported client report status %s',
    async (status) => {
      const { context } = fixture()
      await expect(
        mcpImageUploadComplete(context, 'image', status)
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      expect(provider.status).not.toHaveBeenCalled()
    }
  )

  it('persists a sanitized 415 failure once and repeats it on later reads', async () => {
    const { context, image } = fixture()
    const failure = {
      source: 'client_reported',
      reason: 'UNSUPPORTED_IMAGE',
      httpStatus: 415
    }
    prismaMock.cloudflareImage.findUniqueOrThrow
      .mockResolvedValueOnce(image as never)
      .mockResolvedValue({ ...image, mcpUpload: { failure } } as never)
    const expected = {
      extensions: {
        code: 'MEDIA_UPLOAD_FAILED',
        reason: 'UNSUPPORTED_IMAGE',
        httpStatus: 415
      }
    }
    await expect(
      mcpImageUploadComplete(context, 'image', 415)
    ).rejects.toMatchObject(expected)
    await expect(
      mcpImageUploadComplete(context, 'image')
    ).rejects.toMatchObject(expected)
    expect(
      prismaMock.cloudflareImage.updateMany
    ).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'image',
        userId: 'owner',
        uploaded: false,
        mcpUpload: { equals: {} }
      },
      data: { mcpUpload: { failure } }
    })
  })

  it.each(['ready', 'unknown'] as const)(
    'rechecks provider status after storing a report: %s',
    async (status) => {
      const { context } = fixture()
      provider.status
        .mockResolvedValueOnce('processing')
        .mockResolvedValueOnce(status)
      const result = mcpImageUploadComplete(context, 'image', 415)
      if (status === 'ready') await expect(result).resolves.toBe(true)
      else
        await expect(result).rejects.toMatchObject({
          extensions: { code: 'DEPENDENCY_UNAVAILABLE' }
        })
      expect(prismaMock.cloudflareImage.updateMany).toHaveBeenCalledOnce()
    }
  )

  it('does not store a failure outside a read-stage upload', async () => {
    const { context } = fixture()
    context.stage = 'output'
    await expect(
      mcpImageUploadComplete(context, 'image', 415)
    ).rejects.toMatchObject({ extensions: { code: 'DEPENDENCY_UNAVAILABLE' } })
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
  })
})
