import 'cloudflare/shims/web'

import { APIError } from 'cloudflare'
import sharp from 'sharp'

import { logger } from '../logger'
import { createImageByDirectUpload } from '../schema/cloudflare/image/service'

import { imageHash, validateImageInput } from './mcpImageInput'
import { cloudflareUploadProvider } from './mcpImageProvider'

vi.mock('../schema/cloudflare/image/service', () => ({
  createImageByDirectUpload: vi.fn()
}))
vi.mock('../logger', () => ({ logger: { warn: vi.fn() } }))

const file = (bytes: Buffer, mime = 'image/png', name = 'fixture.png') => ({
  name,
  mime: mime as 'image/png',
  size: bytes.length,
  sha256: imageHash(bytes)
})

describe('trusted image content validation', () => {
  it.each(['png', 'jpeg', 'webp', 'gif'] as const)(
    'decodes actual %s bytes and derives image metadata',
    async (format) => {
      const bytes = await sharp({
        create: { width: 4, height: 3, channels: 3, background: 'red' }
      })
        .toFormat(format)
        .toBuffer()
      const metadata = await validateImageInput(
        bytes,
        file(bytes, `image/${format}`, `fixture.${format}`)
      )
      expect(metadata).toMatchObject({ width: 4, height: 3 })
      expect(metadata.blurhash).toHaveLength(36)
    }
  )

  it('rejects false hashes, format declarations, unsupported decoded content and oversized dimensions', async () => {
    const bytes = await sharp({
      create: { width: 4, height: 3, channels: 3, background: 'red' }
    })
      .png()
      .toBuffer()
    await expect(
      validateImageInput(bytes, { ...file(bytes), sha256: '0'.repeat(64) })
    ).rejects.toThrow()
    await expect(
      validateImageInput(bytes, file(bytes, 'image/jpeg', 'fixture.jpg'))
    ).rejects.toThrow()
    await expect(
      validateImageInput(bytes, file(bytes, 'image/png', 'fixture.gif'))
    ).rejects.toThrow()
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3"/></svg>'
    )
    await expect(validateImageInput(svg, file(svg))).rejects.toThrow()
    const wide = await sharp({
      create: { width: 12001, height: 1, channels: 3, background: 'red' }
    })
      .png()
      .toBuffer()
    await expect(validateImageInput(wide, file(wide))).rejects.toThrow()
    await expect(
      validateImageInput(
        Buffer.from('not an image'),
        file(Buffer.from('not an image'))
      )
    ).rejects.toThrow()
  })
})

describe('credential-owning Cloudflare upload adapter', () => {
  afterEach(() => vi.unstubAllGlobals())

  const provider = () =>
    cloudflareUploadProvider({
      CLOUDFLARE_ACCOUNT_ID: 'controlled-account',
      CLOUDFLARE_IMAGES_TOKEN: 'credential-sentinel'
    })

  it.each([400, 401, 403, 422])(
    'settles structured HTTP %s allocation refusals with redacted numeric diagnostics',
    async (status) => {
      const body = {
        success: false,
        errors: [{ code: 5400, message: 'private' }]
      }
      vi.mocked(createImageByDirectUpload).mockRejectedValueOnce(
        new APIError(status, body, undefined, {})
      )
      await expect(provider().allocate('mcp-test-id')).resolves.toBe('rejected')
      expect(logger.warn).toHaveBeenLastCalledWith({
        event: 'mcp_image_allocation_failed',
        status,
        codes: [5400],
        outcome: 'rejected'
      })
    }
  )

  it.each([
    [408, { success: false, errors: [{ code: 5400 }] }],
    [409, { success: false, errors: [{ code: 5400 }] }],
    [429, { success: false, errors: [{ code: 5400 }] }],
    [500, { success: false, errors: [{ code: 5400 }] }],
    [504, { success: false, errors: [{ code: 5400 }] }],
    [400, { success: true, errors: [{ code: 5400 }] }],
    [403, { success: false, errors: [] }],
    [
      422,
      { success: false, result: { id: 'private-id' }, errors: [{ code: 5400 }] }
    ]
  ])(
    'retains uncertainty for ambiguous HTTP %s allocation responses',
    async (status, body) => {
      vi.mocked(createImageByDirectUpload).mockRejectedValueOnce(
        new APIError(status, body, undefined, {})
      )
      await expect(provider().allocate('mcp-test-id')).rejects.toThrow()
      expect(logger.warn).toHaveBeenLastCalledWith({
        event: 'mcp_image_allocation_failed',
        status,
        codes: expect.any(Array),
        outcome: 'unknown'
      })
      const diagnostic = JSON.stringify(vi.mocked(logger.warn).mock.lastCall)
      expect(diagnostic).not.toContain('private')
      expect(diagnostic).not.toContain('credential-sentinel')
    }
  )

  it('allocates through the ordinary Admin helper with a stable identity and returns only bounded upload instructions', async () => {
    vi.mocked(createImageByDirectUpload).mockResolvedValue({
      id: 'stable-id',
      uploadURL: 'https://upload.imagedelivery.net/capability'
    })
    const result = await provider().allocate('stable-id')
    expect(createImageByDirectUpload).toHaveBeenCalledWith('stable-id')
    expect(result).toEqual({
      provider: 'cloudflare-images',
      url: 'https://upload.imagedelivery.net/capability',
      method: 'POST',
      encoding: 'multipart/form-data'
    })
    expect(JSON.stringify(result)).not.toContain('credential-sentinel')
    vi.mocked(createImageByDirectUpload).mockResolvedValue({
      id: 'foreign',
      uploadURL: 'https://upload.imagedelivery.net/capability'
    })
    await expect(provider().allocate('stable-id')).rejects.toThrow()
    vi.mocked(createImageByDirectUpload).mockResolvedValue({
      id: 'stable-id',
      uploadURL: 'http://169.254.169.254/private'
    })
    await expect(provider().allocate('stable-id')).rejects.toThrow()
  })

  it('uses one persisted custom identity and authenticated status, without exposing credentials or allocation as readiness', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return Response.json({
        success: true,
        result: {
          id: 'stable-id',
          draft: calls.length === 1,
          uploaded: '2026-11-21T00:00:00Z'
        }
      })
    })
    const adapter = provider()
    expect(
      await adapter.dispatch(
        'stable-id',
        Buffer.from('validated input'),
        'image/png'
      )
    ).toBe('processing')
    expect((calls[0].init?.body as FormData).get('id')).toBe('stable-id')
    expect(calls[0].init?.redirect).toBe('error')
    expect(await adapter.status('stable-id')).toBe('ready')
    expect(calls[1].url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/controlled-account/images/v1/stable-id'
    )
    expect(calls[1].init?.headers).toEqual({
      Authorization: 'Bearer credential-sentinel'
    })
  })

  it.each([401, 403, 413, 415])(
    'recognizes a documented refusal with a valid failure envelope, HTTP %s',
    async (status) => {
      vi.stubGlobal('fetch', async () =>
        Response.json(
          {
            success: false,
            result: null,
            errors: [{ code: 10000, message: 'private-provider-error' }]
          },
          { status }
        )
      )
      expect(
        await provider().dispatch(
          'stable-id',
          Buffer.from('validated input'),
          'image/png'
        )
      ).toBe('rejected')
    }
  )

  it.each([
    [400, { success: false, errors: [{ code: 5408 }] }],
    [409, { success: false, errors: [{ code: 10000 }] }],
    [408, { success: false, errors: [{ code: 10000 }] }],
    [500, { success: false, errors: [{ code: 10000 }] }],
    [413, { success: true, result: { id: 'stable-id' } }],
    [415, { success: false, errors: [] }],
    [
      403,
      { success: false, result: { id: 'stable-id' }, errors: [{ code: 10000 }] }
    ]
  ])(
    'keeps ambiguous or contradictory HTTP %s replies unresolved',
    async (status, body) => {
      vi.stubGlobal('fetch', async () => Response.json(body, { status }))
      await expect(
        provider().dispatch(
          'stable-id',
          Buffer.from('validated input'),
          'image/png'
        )
      ).rejects.toThrow('unresolved')
    }
  )

  it('keeps an unreadable rejection response unresolved', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response('not json', { status: 413 })
    )
    await expect(
      provider().dispatch(
        'stable-id',
        Buffer.from('validated input'),
        'image/png'
      )
    ).rejects.toThrow('unresolved')
  })

  it('keeps missing allocations, forged identities, redirects and lost responses unresolved', async () => {
    const adapter = provider()
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    expect(await adapter.status('stable-id')).toBe('unknown')
    vi.stubGlobal('fetch', async () =>
      Response.json({
        success: true,
        result: { id: 'foreign-id', uploaded: 'now' }
      })
    )
    await expect(adapter.status('stable-id')).rejects.toThrow()
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/' }
        })
    )
    await expect(
      adapter.dispatch('stable-id', Buffer.from('validated input'), 'image/png')
    ).rejects.toThrow('unresolved')
    vi.stubGlobal('fetch', async () => {
      throw new Error('controlled lost HTTP response')
    })
    await expect(
      adapter.dispatch('stable-id', Buffer.from('validated input'), 'image/png')
    ).rejects.toThrow()
  })
})
