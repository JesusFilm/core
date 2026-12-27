import { prismaMock } from '../../test/prismaMock'

import { cloudflareUploadProvider } from './mcpImageProvider'
import { mcpImageUploadComplete } from './mcpImageUploadStatus'
import type { McpUploadContext } from './mcpMediaUpload'
import { retainUploadObservation } from './mcpMediaUploadEvidence'

vi.mock('./mcpImageProvider', () => ({ cloudflareUploadProvider: vi.fn() }))
vi.mock('./mcpMediaUploadEvidence', () => ({
  retainUploadObservation: vi.fn(async () => undefined)
}))

function fixture() {
  const image = {
    id: 'original-image',
    userId: 'alice',
    teamId: 'team',
    uploaded: false,
    mcpUpload: {
      connectionId: 'connection',
      journeyId: 'journey',
      payloadHash: 'original-hash'
    }
  }
  prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue(image as never)
  const status = vi.fn(async () => 'ready')
  vi.mocked(cloudflareUploadProvider).mockReturnValue({ status } as never)
  const context = {
    userId: 'alice',
    connectionId: 'connection',
    journeyId: 'journey',
    teamId: 'team',
    stage: 'read',
    check: vi.fn(async () => undefined),
    input: {
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: image.id, httpStatus: 415 }
    }
  } as unknown as McpUploadContext
  return { image, status, context }
}

describe('image completion evidence', () => {
  beforeEach(() => vi.clearAllMocks())

  it('retains provider readiness before completing the ordinary image', async () => {
    const f = fixture()
    await expect(mcpImageUploadComplete(f.context, f.image.id)).resolves.toBe(
      true
    )
    expect(retainUploadObservation).toHaveBeenCalledWith(
      prismaMock,
      expect.objectContaining({
        id: f.image.id,
        userId: 'alice',
        kind: 'image_upload',
        uploadProviderId: f.image.id,
        mcpUpload: f.image.mcpUpload
      }),
      { terminal: 'cloudflare:ready' }
    )
  })

  it('retains late readiness after a client failure report', async () => {
    const f = fixture()
    f.status.mockResolvedValueOnce('processing')
    await expect(
      mcpImageUploadComplete(f.context, f.image.id, 415)
    ).resolves.toBe(true)
    expect(retainUploadObservation).toHaveBeenCalledOnce()
  })

  it('retains authenticated evidence but masks output after withdrawal', async () => {
    const f = fixture()
    vi.mocked(f.context.check)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('ACCESS_DENIED_OR_NOT_FOUND'))
    await expect(mcpImageUploadComplete(f.context, f.image.id)).rejects.toThrow(
      'ACCESS_DENIED_OR_NOT_FOUND'
    )
    expect(retainUploadObservation).toHaveBeenCalledOnce()
  })

  it.each(['unknown', 'processing'] as const)(
    'does not release %s provider state',
    async (status) => {
      const f = fixture()
      f.status.mockResolvedValue(status)
      await mcpImageUploadComplete(f.context, f.image.id).catch(() => undefined)
      expect(retainUploadObservation).not.toHaveBeenCalled()
    }
  )
})
