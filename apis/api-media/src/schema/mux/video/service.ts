import Mux from '@mux/mux-node'

import { MaxResolutionTierEnum } from './enums/maxResolutionTierEnum'

type MuxGeneratedSubtitleLanguageCode = NonNullable<
  NonNullable<
    NonNullable<
      NonNullable<
        Parameters<Mux['video']['uploads']['create']>[0]['new_asset_settings']
      >['inputs']
    >[number]['generated_subtitles']
  >[number]['language_code']
>

// Define valid language codes as a Record keyed by the union type
// satisfies will error at compile time if any value from MuxLanguageCodeUnion is missing, ergo needs to be a Record and not a Union as unions do not support this.
const VALID_MUX_LANGUAGE_CODES = {
  en: true,
  es: true,
  it: true,
  pt: true,
  de: true,
  fr: true,
  pl: true,
  ru: true,
  nl: true,
  ca: true,
  tr: true,
  sv: true,
  uk: true,
  no: true,
  fi: true,
  sk: true,
  el: true,
  cs: true,
  hr: true,
  da: true,
  ro: true,
  bg: true
} as const satisfies Record<MuxGeneratedSubtitleLanguageCode, true>

// Extract the keys at runtime - these are guaranteed to match the union type
const VALID_MUX_GENERATED_SUBTITLE_LANGUAGE_CODES: MuxGeneratedSubtitleLanguageCode[] =
  Object.keys(
    VALID_MUX_LANGUAGE_CODES
  ) as Array<MuxGeneratedSubtitleLanguageCode>

// This validates that the language code is a member of the union type at runtime
export function isValidMuxGeneratedSubtitleLanguageCode(
  value: string | null | undefined
): value is MuxGeneratedSubtitleLanguageCode {
  // we want to return true to account for the case where the user does not want to generate subtitles
  if (value == null) return true
  return VALID_MUX_GENERATED_SUBTITLE_LANGUAGE_CODES.includes(
    value as MuxGeneratedSubtitleLanguageCode
  )
}

// Type guard to safely check if a value is a valid MaxResolutionTierEnum key
export function isValidMaxResolutionTier(
  value: string
): value is keyof typeof MaxResolutionTierEnum {
  return Object.prototype.hasOwnProperty.call(MaxResolutionTierEnum, value)
}

// Safely get MaxResolutionTierEnum value with fallback
export function getMaxResolutionValue(
  maxResolution: string | null | undefined
): '1080p' | '1440p' | '2160p' | undefined {
  if (!maxResolution) return undefined

  if (isValidMaxResolutionTier(maxResolution)) {
    return MaxResolutionTierEnum[maxResolution]
  }

  // Log warning for invalid values and fallback to default
  console.warn(
    `Invalid maxResolution value: ${maxResolution}. Falling back to 'fhd'.`
  )
  return MaxResolutionTierEnum.fhd
}

function getClient(userGenerated: boolean): Mux {
  if (userGenerated) {
    if (process.env.MUX_UGC_ACCESS_TOKEN_ID == null)
      throw new Error('Missing MUX_UGC_ACCESS_TOKEN_ID')

    if (process.env.MUX_UGC_SECRET_KEY == null)
      throw new Error('Missing MUX_UGC_SECRET_KEY')

    return new Mux({
      tokenId: process.env.MUX_UGC_ACCESS_TOKEN_ID,
      tokenSecret: process.env.MUX_UGC_SECRET_KEY
    })
  }

  if (process.env.MUX_ACCESS_TOKEN_ID == null)
    throw new Error('Missing MUX_ACCESS_TOKEN_ID')

  if (process.env.MUX_SECRET_KEY == null)
    throw new Error('Missing MUX_SECRET_KEY')

  return new Mux({
    tokenId: process.env.MUX_ACCESS_TOKEN_ID,
    tokenSecret: process.env.MUX_SECRET_KEY
  })
}

export async function createVideoByDirectUpload(
  userGenerated: boolean,
  maxResolution?: Mux.Video.Asset['max_resolution_tier'],
  downloadable = false,
  generateSubtitlesInput?: {
    languageCode: string
    languageName: string
  } | null,
  identity?: string
): Promise<{ id: string; uploadUrl: string }> {
  if (process.env.CORS_ORIGIN == null) throw new Error('Missing CORS_ORIGIN')

  const generateSubtitles =
    generateSubtitlesInput != null && userGenerated ? true : false

  // if generating subs, validate the language code
  if (generateSubtitles) {
    if (
      !isValidMuxGeneratedSubtitleLanguageCode(
        generateSubtitlesInput!.languageCode
      )
    ) {
      throw new Error(
        `Invalid language code: ${generateSubtitlesInput!.languageCode}`
      )
    }
  }

  const input: Parameters<Mux['video']['uploads']['create']>[0] = {
    cors_origin: process.env.CORS_ORIGIN,
    new_asset_settings: {
      ...(identity ? { passthrough: identity } : {}),
      encoding_tier: generateSubtitles ? 'premium' : 'smart',
      playback_policy: ['public'],
      max_resolution_tier: userGenerated ? '1080p' : maxResolution,
      static_renditions: downloadable
        ? [
            { resolution: '270p' },
            { resolution: '360p' },
            { resolution: '480p' },
            { resolution: '720p' },
            { resolution: '1080p' },
            { resolution: '1440p' },
            { resolution: '2160p' }
          ]
        : [],
      inputs: generateSubtitles
        ? [
            {
              generated_subtitles: [
                {
                  language_code: generateSubtitlesInput!
                    .languageCode as MuxGeneratedSubtitleLanguageCode,
                  name: generateSubtitlesInput!.languageName
                }
              ]
            }
          ]
        : []
    }
  }
  const uploads = getClient(userGenerated).video.uploads
  const response = await (identity
    ? uploads.create(input, { maxRetries: 0, timeout: 10000 })
    : uploads.create(input))

  const id = response.id
  const uploadUrl = response.url

  if (id == null || uploadUrl == null)
    throw new Error("Couldn't get upload information from cloudflare")

  return {
    id,
    uploadUrl
  }
}

export async function createVideoFromUrl(
  url: string,
  userGenerated: boolean,
  maxResolution?: Mux.Video.Asset['max_resolution_tier'],
  downloadable = false
): Promise<Mux.Video.Asset> {
  return await getClient(userGenerated).video.assets.create({
    inputs: [
      {
        url
      }
    ],
    encoding_tier: 'smart',
    playback_policy: ['public'],
    max_resolution_tier: userGenerated ? '1080p' : maxResolution,
    static_renditions: downloadable
      ? [
          { resolution: '270p' },
          { resolution: '360p' },
          { resolution: '480p' },
          { resolution: '720p' },
          { resolution: '1080p' },
          { resolution: '1440p' },
          { resolution: '2160p' }
        ]
      : []
  })
}

export async function getVideo(
  videoId: string,
  userGenerated: boolean,
  bounded = false
): Promise<Mux.Video.Asset> {
  return await getClient(userGenerated).video.assets.retrieve(
    videoId,
    ...(bounded ? [{ maxRetries: 0, timeout: 10000 }] : [])
  )
}

export async function getUpload(
  uploadId: string,
  userGenerated: boolean,
  bounded = false
): Promise<Mux.Video.Upload> {
  return await getClient(userGenerated).video.uploads.retrieve(
    uploadId,
    ...(bounded ? [{ maxRetries: 0, timeout: 10000 }] : [])
  )
}

export async function deleteVideo(
  videoId: string,
  userGenerated: boolean
): Promise<boolean> {
  try {
    await getClient(userGenerated).video.assets.delete(videoId)
    return true
  } catch (error) {
    if (
      !error ||
      typeof error !== 'object' ||
      !('status' in error) ||
      error.status !== 404
    )
      throw error
    return false
  }
}

export async function enableDownload(
  assetId: string,
  userGenerated: boolean,
  resolution: string
): Promise<void> {
  // get existing static renditions
  const existingAsset =
    await getClient(userGenerated).video.assets.retrieve(assetId)

  // skip if the resolution already exists
  if (
    existingAsset.static_renditions?.files?.some(
      (file) => file.resolution === resolution
    )
  )
    return

  await getClient(userGenerated).post(
    `/video/v1/assets/${assetId}/static-renditions`,
    {
      body: {
        resolution
      }
    }
  )
}

export async function getStaticRenditions(
  assetId: string,
  userGenerated: boolean
): Promise<Mux.Video.Asset['static_renditions']> {
  const asset = await getClient(userGenerated).video.assets.retrieve(assetId)
  return asset.static_renditions
}
