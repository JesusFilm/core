import {
  hasValidRenditionMetadata,
  mapMuxRenditionToDownloadMetadata
} from '../downloads/muxRenditionMetadata'

import { resolveHttpSize } from './httpSize'
import type {
  HttpSizeClient,
  MuxAssetLike,
  MuxRenditionFields,
  MuxStaticRenditionFile,
  ResolveSizeResult
} from './types'

// Mux static rendition download URLs look like
// https://stream.mux.com/{playbackId}/{resolution}.mp4
const MUX_RENDITION_URL_PATTERN = /\/([0-9]+p)\.mp4(?:$|\?)/
const MUX_PLAYBACK_ID_URL_PATTERN = /^https:\/\/stream\.mux\.com\/([^/?#]+)\//

// Mux's filesize field is a decimal-string byte count. Only accept a
// strictly digit string — parseInt/Number would also accept trailing
// garbage ("500bytes"), exponential notation ("1e3"), or hex ("0x10").
const MUX_FILESIZE_PATTERN = /^[0-9]+$/

function parseMuxFilesize(filesize: string | null | undefined): number | null {
  if (filesize == null || !MUX_FILESIZE_PATTERN.test(filesize)) return null
  const size = Number(filesize)
  return Number.isSafeInteger(size) && size > 0 ? size : null
}

export function extractMuxResolutionFromUrl(url: string): string | null {
  const match = MUX_RENDITION_URL_PATTERN.exec(url)
  return match?.[1] ?? null
}

function extractMuxPlaybackIdFromUrl(url: string): string | null {
  const match = MUX_PLAYBACK_ID_URL_PATTERN.exec(url)
  return match?.[1] ?? null
}

// A Download can still point at a previous asset after its variant is
// relinked, and that asset's renditions say nothing about this file.
function isUrlOnAsset(url: string, muxAsset: MuxAssetLike | null): boolean {
  const playbackId = extractMuxPlaybackIdFromUrl(url)
  if (playbackId == null) return false
  return (muxAsset?.playback_ids ?? []).some(
    (assetPlaybackId) => assetPlaybackId?.id === playbackId
  )
}

// Only what Mux processing would itself write, and only when the ready
// renditions agree on it, so a verify run never stores a guess. A rendition
// without dimensions is left out, so it cannot zero the stored ones.
function agreedRenditionFields(
  files: Array<MuxStaticRenditionFile | null>
): MuxRenditionFields | undefined {
  const candidates = new Map<string, MuxRenditionFields>()
  for (const file of files) {
    if (file == null || !hasValidRenditionMetadata(file)) continue
    if (!file.height || !file.width) continue
    const { bitrate, height, width } = mapMuxRenditionToDownloadMetadata(file)
    const fields = { bitrate, height, width }
    candidates.set(JSON.stringify(fields), fields)
  }
  if (candidates.size !== 1) return undefined
  const [fields] = candidates.values()
  return fields
}

function resolveFromRenditionMetadata(
  url: string,
  muxAsset: MuxAssetLike | null
): ResolveSizeResult | null {
  if (!isUrlOnAsset(url, muxAsset)) return null

  const resolution = extractMuxResolutionFromUrl(url)
  if (resolution == null) return null

  // Only a `ready` rendition is download-ready; `preparing`, `skipped`, and
  // `errored` renditions must fall back to HTTP verification.
  const readyFiles = (muxAsset?.static_renditions?.files ?? []).filter(
    (file) => file?.resolution === resolution && file.status === 'ready'
  )
  if (readyFiles.length === 0) return null

  const filesizes = new Set<number>()
  let hasUnparseableFilesize = false
  for (const file of readyFiles) {
    const filesize = parseMuxFilesize(file?.filesize)
    if (filesize == null) hasUnparseableFilesize = true
    else filesizes.add(filesize)
  }

  // No ready rendition reports a usable filesize — fall back to HTTP
  // verification rather than treating an absence of data as a conflict.
  if (filesizes.size === 0) return null

  // A parseable filesize alongside either a disagreeing filesize or an
  // unparseable one on another ready rendition is inconsistent metadata,
  // not a value to guess between — skip and report it rather than
  // silently trusting whichever rendition happened to parse.
  if (filesizes.size > 1 || hasUnparseableFilesize) {
    return { size: null, errorCode: 'sizeConflict' }
  }

  const [filesize] = filesizes
  const renditionFields = agreedRenditionFields(readyFiles)
  return {
    size: filesize,
    errorCode: null,
    ...(renditionFields != null ? { renditionFields } : {})
  }
}

/**
 * Mux is the primary provider. Prefer the matching static rendition's
 * filesize when the URL is on that asset's playback ID; if the URL is on
 * another asset, or the rendition is missing, unmatched, or reports an
 * invalid size, verify the final Mux URL directly over HTTP.
 */
export async function resolveMuxSize(
  url: string,
  muxAsset: MuxAssetLike | null,
  httpClient: HttpSizeClient
): Promise<ResolveSizeResult> {
  const fromRendition = resolveFromRenditionMetadata(url, muxAsset)
  if (fromRendition != null) return fromRendition

  return resolveHttpSize(url, httpClient)
}
