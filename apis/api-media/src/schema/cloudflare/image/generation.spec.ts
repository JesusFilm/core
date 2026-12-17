import sharp from 'sharp'

import { imageByteLimit } from '@core/yoga/mcp/mediaJobContract'

import { generateImage } from './generation'

const env = {
  CLOUDFLARE_ACCOUNT_ID: 'controlled-account',
  CLOUDFLARE_IMAGES_TOKEN: 'shared-credential-sentinel'
}
const image = (format: 'jpeg' | 'png') =>
  sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } })
    .toFormat(format)
    .toBuffer()

describe('shared Workers AI generation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(['jpeg', 'png'] as const)(
    'uses the Editor account, credential and multipart model request and validates %s bytes',
    async (format) => {
      const bytes = await image(format)
      const fetcher = vi.fn().mockResolvedValue(
        Response.json({
          success: true,
          result: { image: bytes.toString('base64') }
        })
      )
      vi.stubGlobal('fetch', fetcher)
      const generated = await generateImage('private-prompt-sentinel', env)
      expect(generated).toMatchObject({
        bytes,
        mime: `image/${format}`,
        metadata: { width: 4, height: 3, blurhash: expect.any(String) }
      })
      expect(fetcher).toHaveBeenCalledTimes(1)
      const [url, init] = fetcher.mock.calls[0]
      expect(url).toBe(
        'https://api.cloudflare.com/client/v4/accounts/controlled-account/ai/run/@cf/black-forest-labs/flux-2-klein-9b'
      )
      expect(init).toMatchObject({
        method: 'POST',
        headers: { Authorization: 'Bearer shared-credential-sentinel' },
        redirect: 'error',
        signal: expect.any(AbortSignal)
      })
      expect([...init.body.entries()]).toEqual([
        ['prompt', 'private-prompt-sentinel']
      ])
    }
  )

  it.each([
    'missing',
    'empty',
    'invalid-base64',
    'noncanonical-base64',
    'invalid-image',
    'oversized-image',
    'oversized-body',
    'truncated-image'
  ])('rejects %s without another request', async (failure) => {
    const bytes = await image('jpeg')
    let encoded: string | undefined = bytes.toString('base64')
    if (failure === 'missing') encoded = undefined
    if (failure === 'empty') encoded = ''
    if (failure === 'invalid-base64') encoded += '\n'
    if (failure === 'noncanonical-base64') encoded = 'Zh=='
    if (failure === 'invalid-image')
      encoded = Buffer.from('invalid').toString('base64')
    if (failure === 'oversized-image')
      encoded = Buffer.alloc(imageByteLimit + 1).toString('base64')
    if (failure === 'truncated-image')
      encoded = bytes.subarray(0, 100).toString('base64')
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        success: true,
        result: { image: encoded },
        ...(failure === 'oversized-body'
          ? { padding: 'x'.repeat(Math.ceil(imageByteLimit / 3) * 4 + 16384) }
          : {})
      })
    )
    vi.stubGlobal('fetch', fetcher)
    await expect(generateImage('private-prompt-sentinel', env)).rejects.toThrow(
      'Generation handoff unresolved'
    )
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('cancels an oversized streamed response before decoding or accepting it', async () => {
    const cancel = vi.fn()
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new Uint8Array(Math.ceil(imageByteLimit / 3) * 4 + 16385)
            )
          },
          cancel
        })
      )
    )
    vi.stubGlobal('fetch', fetcher)
    await expect(generateImage('prompt', env)).rejects.toThrow(
      'Generation handoff unresolved'
    )
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_IMAGES_TOKEN'] as const)(
    'never dispatches without %s',
    async (key) => {
      const fetcher = vi.fn()
      vi.stubGlobal('fetch', fetcher)
      await expect(
        generateImage('prompt', { ...env, [key]: undefined })
      ).rejects.toThrow()
      expect(fetcher).not.toHaveBeenCalled()
    }
  )
})
