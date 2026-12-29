import { mp4File } from './mp4File.mock'
import { readVideoMetadata } from './readVideoMetadata'

const originalCreateElement = document.createElement.bind(document)

function mockVideoElement({
  duration = NaN,
  width = 0,
  height = 0,
  error
}: {
  duration?: number
  width?: number
  height?: number
  error?: { code: number; message: string }
}): void {
  vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
    const element = originalCreateElement(tagName)
    if (!(element instanceof HTMLVideoElement)) return element

    Object.defineProperties(element, {
      duration: { value: duration },
      videoWidth: { value: width },
      videoHeight: { value: height },
      error: { value: error ?? null },
      load: { value: vi.fn() },
      src: {
        set() {
          setTimeout(() => {
            element.dispatchEvent(
              new Event(error == null ? 'loadedmetadata' : 'error')
            )
          }, 0)
        }
      }
    })
    return element
  })
}

describe('readVideoMetadata', () => {
  const revokeObjectURL = vi.fn()

  beforeEach(() => {
    revokeObjectURL.mockClear()
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:video'),
        revokeObjectURL
      })
    )
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('uses what the browser reports when it can decode the video', async () => {
    mockVideoElement({ duration: 123.4, width: 1920, height: 1080 })

    await expect(readVideoMetadata(mp4File())).resolves.toEqual({
      duration: 123,
      durationMs: 123400,
      width: 1920,
      height: 1080
    })
    expect(console.warn).not.toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:video')
  })

  it('takes dimensions from the container when the browser plays audio only', async () => {
    mockVideoElement({ duration: 5.02 })

    await expect(readVideoMetadata(mp4File())).resolves.toEqual({
      duration: 5,
      durationMs: 5020,
      width: 1280,
      height: 720
    })
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('codec: hvc1')
    )
  })

  it('reads the container when the browser rejects the file', async () => {
    mockVideoElement({ error: { code: 4, message: 'no supported streams' } })

    await expect(readVideoMetadata(mp4File())).resolves.toEqual({
      duration: 5,
      durationMs: 5000,
      width: 1280,
      height: 720
    })
  })

  it('takes duration from the container when the browser reports it as infinite', async () => {
    mockVideoElement({ duration: Infinity, width: 640, height: 360 })

    await expect(readVideoMetadata(mp4File())).resolves.toEqual({
      duration: 5,
      durationMs: 5000,
      width: 640,
      height: 360
    })
  })

  it('accepts a clip shorter than half a second', async () => {
    mockVideoElement({ duration: 0.4, width: 1280, height: 720 })

    await expect(readVideoMetadata(mp4File())).resolves.toMatchObject({
      duration: 1,
      durationMs: 400
    })
  })

  it('rejects a file without a video track and states what was read', async () => {
    mockVideoElement({ duration: 5 })

    await expect(
      readVideoMetadata(mp4File({ videoTrack: false }))
    ).rejects.toThrow(
      'Video metadata is missing duration or dimensions (type: video/mp4, browser: duration 5 size 0x0, media error: none, container: duration 5 size 0x0, codec: unknown)'
    )
  })

  it('rejects an unreadable file and states the media error', async () => {
    mockVideoElement({ error: { code: 4, message: 'no supported streams' } })

    await expect(
      readVideoMetadata(new File(['test'], 'test.avi'))
    ).rejects.toThrow(
      'Unable to read video metadata (type: unknown, browser: duration NaN size 0x0, media error: code 4 no supported streams, container: not readable as MP4, codec: unknown)'
    )
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:video')
  })
})
