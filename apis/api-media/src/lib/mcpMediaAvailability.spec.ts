import { generateKeyPairSync } from 'node:crypto'

import {
  configuredMedia,
  createMediaAvailabilityHandler,
  probeMediaAvailability
} from '@core/yoga/mcp/mediaAvailability'

import { configuredApiMedia } from './mcpMediaAvailability'

const trust = {
  issuer: 'http://127.0.0.1:4011',
  audience: 'http://127.0.0.1:4000/mcp/reads',
  environment: 'local',
  publicKey: generateKeyPairSync('rsa', {
    modulusLength: 2048
  }).publicKey.export({ format: 'jwk' })
}
const config = {
  url: 'http://127.0.0.1:4005/mcp/media-sources',
  internalSecret: 'controlled-media-secret-32-characters'
}

describe('media participant availability', () => {
  const generationEnv = {
    MCP_MEDIA_ENABLED: 'true',
    MCP_IMAGE_UPLOADS_ENABLED: 'true',
    MCP_VIDEO_UPLOADS_ENABLED: 'true',
    MCP_IMAGE_GENERATION_ENABLED: 'true',
    CLOUDFLARE_ACCOUNT_ID: 'controlled-account',
    CLOUDFLARE_IMAGES_TOKEN: 'shared-images-credential'
  }

  it('advertises generation with ordinary Editor configuration without a separate AI key', async () => {
    const handler = createMediaAvailabilityHandler(
      trust,
      config.internalSecret,
      configuredApiMedia(generationEnv)
    )
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) =>
      handler(new Request(url, init))
    )
    expect(await probeMediaAvailability(config, trust)).toMatchObject({
      imageGeneration: true,
      imageUploads: true,
      videoUploads: true
    })
  })

  it.each([
    { MCP_IMAGE_GENERATION_ENABLED: 'false' },
    { CLOUDFLARE_ACCOUNT_ID: undefined },
    { CLOUDFLARE_ACCOUNT_ID: '' },
    { CLOUDFLARE_ACCOUNT_ID: '../other-account' },
    { CLOUDFLARE_IMAGES_TOKEN: undefined },
    { CLOUDFLARE_IMAGES_TOKEN: ' ' }
  ])(
    'withholds generation for disabled or missing configuration without changing upload flags: %j',
    (changed) => {
      expect(
        configuredApiMedia({ ...generationEnv, ...changed })
      ).toMatchObject({
        imageGeneration: false,
        imageUploads: true,
        videoUploads: true
      })
    }
  )

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('bounds a stalled dependency and checks it again after recovery', async () => {
    vi.useFakeTimers()
    const fetcher = vi
      .fn()
      .mockImplementation(() => new Promise(() => undefined))
    vi.stubGlobal('fetch', fetcher)
    const stalled = probeMediaAvailability(config, trust)
    await vi.advanceTimersByTimeAsync(250)
    expect(await stalled).toMatchObject({
      state: 'unavailable',
      sources: false
    })
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true)
    fetcher.mockResolvedValue(
      Response.json(configuredMedia({ MCP_MEDIA_ENABLED: 'true' }))
    )
    expect(await probeMediaAvailability(config, trust)).toMatchObject({
      state: 'configured',
      sources: true
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('rejects orphan generation and upload flags instead of advertising absent endpoints', () => {
    expect(() =>
      configuredMedia({ MCP_IMAGE_GENERATION_ENABLED: 'true' })
    ).toThrow()
    expect(() =>
      configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_GENERATION_ENABLED: 'true'
      })
    ).toThrow()
    expect(() => configuredMedia({ MCP_MEDIA_ENABLED: 'yes' })).toThrow()
    expect(configuredMedia({})).toMatchObject({
      state: 'disabled',
      sources: false
    })
  })

  it('reports separately configured source and job paths without provider effects', async () => {
    const handler = createMediaAvailabilityHandler(
      trust,
      config.internalSecret,
      configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
    )
    const fetcher = vi.fn(async (url: URL, init: RequestInit) =>
      handler(new Request(url, init))
    )
    vi.stubGlobal('fetch', fetcher)
    expect(await probeMediaAvailability(config, trust)).toMatchObject({
      state: 'configured',
      sources: true,
      imageUploads: false,
      imageGeneration: false
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0][0])).toBe(
      'http://127.0.0.1:4005/mcp/media-capabilities'
    )
  })

  it('fails closed for wrong participants, refusal and malformed output without leaking errors', async () => {
    const handler = createMediaAvailabilityHandler(
      trust,
      config.internalSecret,
      configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
    )
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) =>
      handler(new Request(url, init))
    )
    expect(
      await probeMediaAvailability(
        { ...config, internalSecret: 'wrong-secret' },
        trust
      )
    ).toMatchObject({ state: 'unavailable', sources: false })
    expect(
      await probeMediaAvailability(config, { ...trust, environment: 'stage' })
    ).toMatchObject({ state: 'unavailable' })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED secret sentinel'))
    )
    expect(await probeMediaAvailability(config, trust)).toMatchObject({
      state: 'unavailable',
      imageGeneration: false
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ sources: true }))
    )
    expect(await probeMediaAvailability(config, trust)).toMatchObject({
      state: 'unavailable'
    })
  })
})
