import { type Mp4Metadata, readMp4Metadata } from './readMp4Metadata'

export interface VideoMetadata {
  duration: number
  durationMs: number
  width: number
  height: number
}

interface BrowserProbe {
  duration: number
  width: number
  height: number
  mediaError: string | null
}

function isPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

async function probeInBrowser(file: File): Promise<BrowserProbe> {
  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement('video')

  try {
    return await new Promise<BrowserProbe>((resolve) => {
      const settle = (mediaError: string | null) =>
        resolve({
          duration: video.duration,
          width: video.videoWidth,
          height: video.videoHeight,
          mediaError
        })

      video.preload = 'metadata'
      video.onloadedmetadata = () => settle(null)
      video.onerror = () =>
        settle(
          video.error == null
            ? 'unknown'
            : `code ${video.error.code} ${video.error.message}`.trim()
        )
      video.src = objectUrl
    })
  } finally {
    video.onloadedmetadata = null
    video.onerror = null
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(objectUrl)
  }
}

function describeSource(
  file: File,
  browser: BrowserProbe,
  container: Mp4Metadata | null
): string {
  return [
    `type: ${file.type === '' ? 'unknown' : file.type}`,
    `browser: duration ${browser.duration} size ${browser.width}x${browser.height}`,
    `media error: ${browser.mediaError ?? 'none'}`,
    container == null
      ? 'container: not readable as MP4'
      : `container: duration ${container.duration} size ${container.width}x${container.height}`,
    `codec: ${container?.videoCodec ?? 'unknown'}`
  ].join(', ')
}

/**
 * Reads the metadata the upload API requires. A browser plays a file whose
 * video codec it cannot decode as audio only, reporting 0x0, although Mux can
 * still transcode it, so gaps are filled from the MP4 container.
 */
export async function readVideoMetadata(file: File): Promise<VideoMetadata> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('Video metadata can only be read in the browser')
  }

  const browser = await probeInBrowser(file)
  const hasBrowserDimensions =
    isPositive(browser.width) && isPositive(browser.height)
  const hasBrowserDuration = isPositive(browser.duration)
  const container =
    hasBrowserDimensions && hasBrowserDuration
      ? null
      : await readMp4Metadata(file)

  const { width, height } = hasBrowserDimensions
    ? browser
    : (container ?? { width: 0, height: 0 })
  const duration = hasBrowserDuration
    ? browser.duration
    : (container?.duration ?? 0)

  if (!isPositive(width) || !isPositive(height) || !isPositive(duration)) {
    const reason =
      browser.mediaError == null
        ? 'Video metadata is missing duration or dimensions'
        : 'Unable to read video metadata'
    throw new Error(`${reason} (${describeSource(file, browser, container)})`)
  }

  if (container != null) {
    console.warn(
      `Browser could not decode video, using container metadata (${describeSource(file, browser, container)})`
    )
  }

  return {
    // Whole seconds, but never 0 for a clip shorter than half a second.
    duration: Math.max(1, Math.round(duration)),
    durationMs: Math.max(1, Math.round(duration * 1000)),
    width,
    height
  }
}
