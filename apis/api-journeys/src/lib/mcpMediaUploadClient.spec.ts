import { readRequest } from '@core/yoga/mcp/readContract'

import { uploadMediaRequest } from './mcpMediaUploadClient'

const id = '11111111-1111-4111-8111-111111111111'
const file = {
  name: 'one.png',
  mime: 'image/png',
  size: 100,
  sha256: 'a'.repeat(64)
}

describe('file upload GraphQL client', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(
    ['image_upload', 'video_upload'].flatMap((kind) =>
      ['IDEMPOTENCY_KEY_REUSED', 'LIMIT_EXCEEDED'].map((code) => ({
        kind,
        code
      }))
    )
  )(
    'preserves the typed $code for $kind without provider details',
    async ({ kind, code }) => {
      vi.stubGlobal('fetch', async () =>
        Response.json({
          errors: [
            {
              message: 'private provider details',
              extensions: { code }
            }
          ]
        })
      )
      const request = readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          idempotencyKey: 'one',
          kind,
          file:
            kind === 'image_upload'
              ? file
              : { ...file, mime: 'video/mp4', name: 'one.mp4' }
        }
      })
      await expect(
        uploadMediaRequest(
          'https://gateway.example',
          'grant',
          id,
          request,
          'read'
        )
      ).resolves.toEqual({
        contractVersion: '1',
        kind: 'read_failure',
        code
      })
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'returns a direct %s capability without attaching, then only exposes a ready source',
    async (kind) => {
      const fetcher = vi.fn().mockResolvedValueOnce(
        Response.json({
          data: {
            [kind === 'image_upload'
              ? 'createCloudflareUploadByFile'
              : 'createMuxVideoUploadByFile']: {
              id,
              uploadUrl:
                kind === 'image_upload'
                  ? 'https://upload.imagedelivery.net/capability'
                  : 'https://storage.googleapis.com/capability'
            }
          }
        })
      )
      vi.stubGlobal('fetch', fetcher)
      const request = readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          idempotencyKey: 'one',
          kind,
          file:
            kind === 'image_upload'
              ? file
              : { ...file, mime: 'video/mp4', name: 'one.mp4' }
        }
      })
      const allocation = await uploadMediaRequest(
        'https://gateway.example/mcp/reads',
        'grant',
        id,
        request,
        'read'
      )
      expect(allocation).toMatchObject({
        kind: 'media_upload',
        jobId: id,
        state: 'provider_allocated',
        upload: { method: kind === 'image_upload' ? 'POST' : 'PUT' }
      })
      expect(allocation).not.toHaveProperty('asset')
      if (kind === 'image_upload')
        expect(allocation).toMatchObject({
          transferFailure: {
            tool: 'journey_media_report_failure',
            input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
          }
        })
      else expect(allocation).not.toHaveProperty('transferFailure')
      expect(fetcher).toHaveBeenCalledWith(
        'https://gateway.example/mcp/media',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'MCP grant' })
        })
      )
      const status = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind }
      })
      fetcher.mockResolvedValueOnce(
        Response.json({
          data:
            kind === 'image_upload'
              ? { cloudflareUploadComplete: false }
              : {
                  getMyMuxVideo: {
                    id,
                    readyToStream: false,
                    playbackId: null,
                    duration: 0
                  }
                }
        })
      )
      const pending = await uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        status,
        'read'
      )
      expect(pending).toMatchObject({ state: 'processing' })
      expect(pending).not.toHaveProperty('asset')
      fetcher.mockResolvedValueOnce(
        Response.json({
          data:
            kind === 'image_upload'
              ? { cloudflareUploadComplete: true }
              : {
                  getMyMuxVideo: {
                    id,
                    readyToStream: true,
                    playbackId: 'playback',
                    duration: 10
                  }
                }
        })
      )
      expect(
        await uploadMediaRequest(
          'https://gateway.example',
          'grant',
          id,
          status,
          'output'
        )
      ).toMatchObject({
        state: 'ready',
        asset:
          kind === 'image_upload'
            ? { source: 'upload', jobId: id }
            : { source: 'mux', videoId: id }
      })
    }
  )

  it.each(['image_upload', 'video_upload'] as const)(
    'surfaces a failed %s without an attachable source',
    async (kind) => {
      vi.stubGlobal('fetch', async () =>
        Response.json({
          errors: [{ extensions: { code: 'MEDIA_UPLOAD_FAILED' } }]
        })
      )
      const request = readRequest.parse({
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind }
      })
      const result = await uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
      expect(result).toMatchObject({
        state: 'failed',
        failure: {
          reason: 'PROVIDER_REJECTED',
          message: 'The media provider could not process this upload.'
        }
      })
      expect(result).not.toHaveProperty('asset')
    }
  )

  it('returns the server-owned unsupported image reason for reports and later polling without leaking provider text', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        errors: [
          {
            message: 'private-provider-body-and-signed-url',
            extensions: {
              code: 'MEDIA_UPLOAD_FAILED',
              reason: 'UNSUPPORTED_IMAGE',
              httpStatus: 415
            }
          }
        ]
      })
    )
    for (const request of [
      {
        tool: 'journey_media_report_failure',
        input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
      },
      {
        tool: 'journey_media_status',
        input: { journeyId: 'journey', jobId: id, kind: 'image_upload' }
      }
    ]) {
      const result = await uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        readRequest.parse(request),
        'read'
      )
      expect(result).toMatchObject({
        state: 'failed',
        mediaKind: 'image_upload',
        failure: {
          reason: 'UNSUPPORTED_IMAGE',
          httpStatus: 415,
          message: 'Cloudflare rejected the file as an unsupported image (415).'
        }
      })
      expect(result).not.toHaveProperty('asset')
      expect(JSON.stringify(result)).not.toContain('private-provider')
    }
  })

  it('returns a ready image for a late failure report and keeps unavailable status retryable', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: { reportCloudflareUploadFailure: true } })
      )
      .mockResolvedValueOnce(
        Response.json({
          errors: [
            {
              message: 'private timeout',
              extensions: { code: 'DEPENDENCY_UNAVAILABLE' }
            }
          ]
        })
      )
    vi.stubGlobal('fetch', fetcher)
    const request = readRequest.parse({
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
    })
    expect(
      await uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
    ).toMatchObject({ state: 'ready', asset: { source: 'upload', jobId: id } })
    await expect(
      uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
    ).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
  })

  it('keeps unavailable image polling retryable instead of reporting a terminal rejection', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        errors: [{ extensions: { code: 'DEPENDENCY_UNAVAILABLE' } }]
      })
    )
    const request = readRequest.parse({
      tool: 'journey_media_status',
      input: { journeyId: 'journey', jobId: id, kind: 'image_upload' }
    })
    await expect(
      uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
    ).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
  })

  it('contains GraphQL failures and rejects unsafe provider URLs', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          errors: [
            { message: 'provider-secret', extensions: { code: 'FORBIDDEN' } }
          ]
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          data: {
            createCloudflareUploadByFile: {
              id,
              uploadUrl: 'http://169.254.169.254/'
            }
          }
        })
      )
    vi.stubGlobal('fetch', fetcher)
    const request = readRequest.parse({
      tool: 'journey_media_start',
      input: {
        journeyId: 'journey',
        kind: 'image_upload',
        idempotencyKey: 'one',
        file
      }
    })
    await expect(
      uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
    ).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
    await expect(
      uploadMediaRequest(
        'https://gateway.example',
        'grant',
        id,
        request,
        'read'
      )
    ).rejects.toThrow('DEPENDENCY_UNAVAILABLE')
  })
})
