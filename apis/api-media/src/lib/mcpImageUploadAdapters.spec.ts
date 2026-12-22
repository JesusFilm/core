import 'cloudflare/shims/web'

import sharp from 'sharp'

import { imageHash, validateImageInput } from './mcpImageInput'
import { cloudflareUploadProvider } from './mcpImageProvider'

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

  it('keeps the fake PNG draft pending before and after a controlled direct-upload 415', async () => {
    const id = 'mcp-11111111-1111-4111-8111-111111111111'
    const bytes = Buffer.from('not a real image')
    expect(bytes).toHaveLength(16)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://upload.imagedelivery.net/')) {
        const upload = (init?.body as FormData).get('file') as File
        expect(upload.name).toBe('11140-invalid.png')
        expect(upload.type).toBe('image/png')
        expect(Buffer.from(await upload.arrayBuffer())).toEqual(bytes)
        return Response.json(
          {
            success: false,
            errors: [{ code: 5455, message: 'controlled unsupported image' }]
          },
          { status: 415 }
        )
      }
      return Response.json({ success: true, result: { id, draft: true } })
    })
    const adapter = provider()
    expect(await adapter.status(id)).toBe('processing')
    const body = new FormData()
    body.set(
      'file',
      new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
      '11140-invalid.png'
    )
    const response = await fetch(
      'https://upload.imagedelivery.net/controlled-fixture',
      { method: 'POST', body }
    )
    expect(response.status).toBe(415)
    expect(await adapter.status(id)).toBe('processing')
  })

  it.each([
    [{ id: 'stable-id', uploaded: 'now' }, 'ready'],
    [{ id: 'stable-id', draft: true, uploaded: 'now' }, 'processing']
  ])('maps successful upload details %j to %s', async (result, expected) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ success: true, result }))
    vi.stubGlobal('fetch', fetcher)
    await expect(
      provider().dispatch(
        'stable-id',
        Buffer.from('validated input'),
        'image/png'
      )
    ).resolves.toBe(expected)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    { success: false, result: { id: 'stable-id', uploaded: 'now' } },
    { success: true, result: { id: 'foreign-id', uploaded: 'now' } },
    { success: true, result: null },
    { success: true, result: { id: 'stable-id', draft: 'true' } }
  ])(
    'preserves validation errors for malformed upload success %j',
    async (body) => {
      const fetcher = vi.fn().mockResolvedValue(Response.json(body))
      vi.stubGlobal('fetch', fetcher)
      await expect(
        provider().dispatch(
          'stable-id',
          Buffer.from('validated input'),
          'image/png'
        )
      ).rejects.toMatchObject({ name: 'ZodError' })
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  )

  it('preserves transport errors without retrying an upload', async () => {
    const failure = new Error('controlled lost HTTP response')
    const fetcher = vi.fn().mockRejectedValue(failure)
    vi.stubGlobal('fetch', fetcher)
    await expect(
      provider().dispatch(
        'stable-id',
        Buffer.from('validated input'),
        'image/png'
      )
    ).rejects.toBe(failure)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    { id: 'stable-id' },
    { id: 'stable-id', draft: false },
    { id: 'stable-id', uploaded: '' },
    { id: 'stable-id', draft: false, uploaded: '' }
  ])('keeps inconclusive image details unknown: %j', async (result) => {
    vi.stubGlobal('fetch', async () => Response.json({ success: true, result }))
    expect(await provider().status('stable-id')).toBe('unknown')
    expect(
      await provider().dispatch(
        'stable-id',
        Buffer.from('validated input'),
        'image/png'
      )
    ).toBe('processing')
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
    [429, { success: false, errors: [{ code: 10000 }] }],
    [500, { success: false, errors: [{ code: 10000 }] }],
    [413, { success: true, result: { id: 'stable-id' } }],
    [415, { success: false, errors: [] }],
    [401, { success: false, errors: [{ code: '10000' }] }],
    [401, { success: false, errors: [{ code: 1.5 }] }],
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
      ).rejects.toThrow('Provider handoff unresolved')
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
