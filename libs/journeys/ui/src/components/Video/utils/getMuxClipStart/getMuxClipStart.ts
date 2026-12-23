interface Playlist {
  text: string
  url: string
}

interface Segment {
  path: string
  byteRange: string | undefined
  start: number
}

interface Rendition {
  url: string
  resolution?: string
}

const SEGMENT_START_TOLERANCE_SECONDS = 0.000001

async function fetchPlaylist(
  url: string,
  signal: AbortSignal
): Promise<Playlist> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Could not load the Mux playlist')
  return { text: await response.text(), url: response.url || url }
}

function videoRendition(
  playlist: Playlist,
  resolution?: string
): Rendition | undefined {
  if (playlist.text.includes('#EXTINF:')) return undefined

  const lines = playlist.text.split(/\r?\n/).map((line) => line.trim())
  for (let index = 0; index < lines.length - 1; index++) {
    const line = lines[index]
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue
    const renditionResolution = /RESOLUTION=([^,]+)/.exec(line)?.[1]
    if (resolution != null && renditionResolution !== resolution) continue
    const uri = lines[index + 1]
    if (!uri || uri.startsWith('#')) continue
    return {
      resolution: renditionResolution,
      url: new URL(uri, playlist.url).href
    }
  }
  throw new Error('The Mux video rendition is missing')
}

function segments(playlist: Playlist): Segment[] {
  const result: Segment[] = []
  let start = 0
  let duration: number | undefined
  let byteRange: string | undefined
  let previousPath: string | undefined
  let previousRangeEnd: number | undefined

  for (const line of playlist.text.split(/\r?\n/).map((line) => line.trim())) {
    if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice('#EXTINF:'.length))
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      byteRange = line.slice('#EXT-X-BYTERANGE:'.length)
    } else if (line && !line.startsWith('#') && duration != null) {
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('The Mux segment duration is invalid')
      }
      const path = new URL(line, playlist.url).pathname
      let normalizedByteRange: string | undefined
      if (byteRange != null) {
        const [lengthText, offsetText] = byteRange.split('@')
        const length = Number(lengthText)
        const offset =
          offsetText == null
            ? previousPath === path
              ? previousRangeEnd
              : undefined
            : Number(offsetText)
        if (
          offset == null ||
          !Number.isFinite(offset) ||
          !Number.isFinite(length) ||
          length <= 0
        ) {
          throw new Error('The Mux segment byte range is invalid')
        }
        normalizedByteRange = `${length}@${offset}`
        previousRangeEnd = offset + length
      } else {
        previousRangeEnd = undefined
      }
      previousPath = path
      result.push({
        path,
        byteRange: normalizedByteRange,
        start
      })
      start += duration
      duration = undefined
      byteRange = undefined
    }
  }
  return result
}

/** Locate the clip's first segment on the original asset's timeline, without assuming a segment length. */
export async function getMuxClipStart(
  playbackId: string,
  startAt: number,
  endAt: number,
  signal: AbortSignal
): Promise<number> {
  const originalUrl = `https://stream.mux.com/${playbackId}.m3u8`
  const clippedUrl = `${originalUrl}?asset_start_time=${startAt}&asset_end_time=${endAt}`
  const [originalMaster, clippedMaster] = await Promise.all([
    fetchPlaylist(originalUrl, signal),
    fetchPlaylist(clippedUrl, signal)
  ])
  const clippedRendition = videoRendition(clippedMaster)
  const originalRendition = videoRendition(
    originalMaster,
    clippedRendition?.resolution
  )
  const [original, clipped] = await Promise.all([
    originalRendition == null
      ? originalMaster
      : fetchPlaylist(originalRendition.url, signal),
    clippedRendition == null
      ? clippedMaster
      : fetchPlaylist(clippedRendition.url, signal)
  ])
  const firstSegment = segments(clipped)[0]
  const match =
    firstSegment == null
      ? undefined
      : segments(original).find(
          (segment) =>
            segment.path === firstSegment.path &&
            segment.byteRange === firstSegment.byteRange
        )
  if (
    match == null ||
    match.start - startAt > SEGMENT_START_TOLERANCE_SECONDS
  ) {
    throw new Error('Could not locate the Mux clip on the original timeline')
  }
  return Math.min(match.start, startAt)
}
