import { getMuxClipStart } from './getMuxClipStart'

describe('getMuxClipStart', () => {
  afterEach(() => vi.restoreAllMocks())

  it('accepts a requested cut at a segment boundary despite decimal accumulation', async () => {
    const full =
      '#EXTM3U\n#EXTINF:4.2,\nintro-0.m4s\n#EXTINF:4.4,\nintro-1.m4s\n#EXTINF:6.4,\nintro-2.m4s\n#EXTINF:5,\nclip.m4s'
    const clip = '#EXTM3U\n#EXTINF:5,\nclip.m4s'
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input) =>
        new Response(
          (typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url
          ).includes('asset_start_time')
            ? clip
            : full
        )
    )

    await expect(
      getMuxClipStart('sample', 15, 20, new AbortController().signal)
    ).resolves.toBe(15)
  })

  it.each([15.00001, 16])(
    'rejects a matching segment starting at %s seconds for a 15-second cut',
    async (segmentStart) => {
      const full = `#EXTM3U\n#EXTINF:${segmentStart},\nintro.m4s\n#EXTINF:5,\nclip.m4s`
      const clip = '#EXTM3U\n#EXTINF:5,\nclip.m4s'
      vi.spyOn(globalThis, 'fetch').mockImplementation(
        async (input) =>
          new Response(
            (typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url
            ).includes('asset_start_time')
              ? clip
              : full
          )
      )

      await expect(
        getMuxClipStart('sample', 15, 20, new AbortController().signal)
      ).rejects.toThrow(
        'Could not locate the Mux clip on the original timeline'
      )
    }
  )

  it('locates the first returned segment using its original timing and matching rendition', async () => {
    const responses: Record<string, string> = {
      'https://stream.mux.com/sample.m3u8':
        '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=960x540,BANDWIDTH=2000\nwrong.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=640x360,BANDWIDTH=1000\nfull.m3u8',
      'https://stream.mux.com/sample.m3u8?asset_start_time=36&asset_end_time=58':
        '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360,BANDWIDTH=1000\nclip.m3u8',
      'https://stream.mux.com/full.m3u8':
        '#EXTM3U\n#EXTINF:4.5,\nhttps://media.example.com/0.m4s\n#EXTINF:5.5,\nhttps://media.example.com/1.m4s\n#EXTINF:6,\nhttps://media.example.com/2.m4s\n#EXTINF:3,\nhttps://media.example.com/3.m4s\n#EXTINF:8,\nhttps://media.example.com/4.m4s\n#EXTINF:7,\nhttps://media.example.com/5.m4s\n#EXTINF:6,\nhttps://media.example.com/6.m4s',
      'https://stream.mux.com/clip.m3u8':
        '#EXTM3U\n#EXTINF:6,\nhttps://another-cdn.example.com/6.m4s\n#EXT-X-ENDLIST'
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const body =
        responses[
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url
        ]
      if (body == null) throw new Error('Unexpected manifest request')
      return new Response(body)
    })

    await expect(
      getMuxClipStart('sample', 36, 58, new AbortController().signal)
    ).resolves.toBe(34)
  })

  it('matches byte-range segments with implicit offsets in the original playlist', async () => {
    const full =
      '#EXTM3U\n#EXTINF:5,\n#EXT-X-BYTERANGE:100@0\nhttps://media.example.com/video.mp4\n#EXTINF:5,\n#EXT-X-BYTERANGE:100\nhttps://media.example.com/video.mp4\n#EXTINF:5,\n#EXT-X-BYTERANGE:100\nhttps://media.example.com/video.mp4'
    const clip =
      '#EXTM3U\n#EXTINF:5,\n#EXT-X-BYTERANGE:100@200\nhttps://media.example.com/video.mp4'
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input) =>
        new Response(
          (typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url
          ).includes('asset_start_time')
            ? clip
            : full
        )
    )

    await expect(
      getMuxClipStart('sample', 12, 15, new AbortController().signal)
    ).resolves.toBe(10)
  })
})
