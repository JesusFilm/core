export interface ParsedVideoFilename {
  videoId: string
  /** Edition lowercased for GraphQL (matches prior importer behaviour). */
  edition: string
  /** Edition as it appeared in the filename (upper- or lower-case). */
  editionDisplay: string
  /**
   * Language id the video variant represents. For a burned-in file this is
   * the burned-in subtitle language; otherwise it matches `audioLanguageId`.
   */
  languageId: string
  /** Version associated with {@link languageId} (raw string, not yet parsed). */
  version: string
  /** Present when the filename uses the 6-segment shape. */
  audioLanguageId?: string
  /** Present when the filename uses the 6-segment shape. */
  audioVersion?: string
  /** True when {@link languageId}/{@link version} come from the burned-in pair. */
  burnedIn: boolean
  /** Raw segments after `<videoId>---<edition>---`. */
  variantSegments: string[]
}

const MP4_EXT = '.mp4'

function isZeroPlaceholder(value: string | undefined): boolean {
  if (value == null) {
    return true
  }

  const trimmed = value.trim()
  return trimmed.length === 0 || trimmed === '0'
}

export function parseVideoFilename(file: string): ParsedVideoFilename | null {
  if (!file.toLowerCase().endsWith(MP4_EXT)) {
    return null
  }

  const stem = file.slice(0, -MP4_EXT.length)
  const parts = stem.split('---')
  if (parts.length !== 4 && parts.length !== 6) {
    return null
  }

  const [videoId, editionDisplay, ...variantSegments] = parts
  if (videoId.trim().length === 0 || editionDisplay.trim().length === 0) {
    return null
  }

  const edition = editionDisplay.toLowerCase()

  if (variantSegments.length === 2) {
    const [languageId, version] = variantSegments
    return {
      videoId,
      edition,
      editionDisplay,
      languageId,
      version,
      burnedIn: false,
      variantSegments
    }
  }

  const [audioLanguageId, audioVersion, burnedLanguageId, burnedVersion] =
    variantSegments
  const burnedLanguageZero = isZeroPlaceholder(burnedLanguageId)
  const burnedVersionZero = isZeroPlaceholder(burnedVersion)
  if (burnedLanguageZero !== burnedVersionZero) {
    return null
  }
  const burnedIn = !burnedLanguageZero && !burnedVersionZero

  return {
    videoId,
    edition,
    editionDisplay,
    languageId: burnedIn ? burnedLanguageId : audioLanguageId,
    version: burnedIn ? burnedVersion : audioVersion,
    audioLanguageId,
    audioVersion,
    burnedIn,
    variantSegments
  }
}
