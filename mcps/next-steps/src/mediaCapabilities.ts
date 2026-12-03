import {
  type MediaAvailability,
  mediaAvailability,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import { mediaCommandNames } from '@core/yoga/mcp/mediaContract'

export function readMediaAvailability(data: unknown): MediaAvailability {
  const parsed = mediaAvailability.safeParse(data)
  return parsed.success ? parsed.data : unavailableMedia('unavailable')
}

const mediaEditDescription =
  'Media commands: ' +
  mediaCommandNames.join(', ') +
  '. image_set preserves omitted metadata and focal fields. image_source_clear retains an ordinary Image. video_source_clear retains an ordinary Video and its playback preferences and layout while clearing the source and owned poster. media_slot_set and media_slot_clear own cover/poster/poll/logo/social references and their children, retaining shared provider assets. video_source_set accepts catalog video plus language, canonical YouTube IDs or ready authorized Mux IDs and optional nested settings for atomic source and playback configuration. video_settings_set enforces fit, timing, captions and background restrictions. ' +
  'card_starter_apply fills an empty existing Card or a Card created by step_add in the same batch. Supply a unique key prefix and one of video, intro, poll, form, quote or cta with an authorized ready source. Use the recipe’s named text fields to replace sample text. Button and poll routes start empty. The entire starter is one saved edit. ' +
  'For social-preview fill-in, use journey_media_search to choose a suitable already available image permitted by this connection. Set it through media_slot_set with target: {slot: "social"} only when settings.primaryImageBlockId is null. Preserve any existing social image. '

function mediaToolDescription(name: string, media: MediaAvailability): string {
  const allocationGuidance = [
    media.imageUploads ? 'Upload images with journey_media_start.' : '',
    media.videoUploads ? 'Upload videos with journey_media_start.' : '',
    media.imageGeneration
      ? 'Generate only when explicitly requested with journey_media_start.'
      : ''
  ]
    .filter(Boolean)
    .join(' ')
  switch (name) {
    case 'journey_read':
      return [
        media.sources
          ? 'Discover permitted ready sources with journey_media_search and attach through typed journey_edit media commands.'
          : '',
        allocationGuidance
      ]
        .filter(Boolean)
        .join(' ')
    case 'journey_media_search':
      return `Sources include image library/history, catalog videos, languages and existing Mux media${media.unsplash ? ', and Unsplash' : ''}. ${allocationGuidance}`.trim()
    case 'journey_edit':
      return [
        media.sources ? mediaEditDescription : '',
        allocationGuidance,
        `Media participant: ${media.state}. Only advertised media alternatives are configured. Provider operation and current access are checked on use.`
      ]
        .filter(Boolean)
        .join(' ')
    case 'journey_media_start':
      return [
        'Start ' +
          [
            media.imageUploads ? 'an image upload up to 10,000,000 bytes' : '',
            media.videoUploads
              ? 'an MP4/MOV video upload up to 1,000,000,000 bytes'
              : '',
            media.imageGeneration ? 'explicitly requested image_generation' : ''
          ]
            .filter(Boolean)
            .join(', ') +
          ' under the ordinary editing grant, without an extra permission prompt.',
        media.imageGeneration
          ? 'Generate ONLY when the user requests generation or accepts a generation suggestion. Ordinary text/layout editing, selecting existing media, and an unaccepted suggestion MUST NOT call image_generation. A model intent flag is not human consent. Generation takes a prompt, allows ten new dispatches per user per rolling 24 hours and one active generation across connections.'
          : '',
        media.imageUploads || media.videoUploads
          ? 'Uploads share two active upload/processing slots per user and bind one file. Send bytes directly to the returned provider upload URL, using multipart field file for Images or UpChunk/PUT for Mux. Keep the capability URL out of chat and logs. Poll this same job for provider-confirmed readiness, then attach separately. Clients unable to transfer bytes use adminLink after sign-in for the same job. Cancellation stops the client transfer; it does not revoke an issued provider capability. Provider defaults govern expiry and retry. File manifest limits are client input validation, not server byte enforcement.'
          : ''
      ]
        .filter(Boolean)
        .join(' ')
    default:
      return ''
  }
}

export function projectMediaTools<
  T extends {
    name: string
    inputSchema: Record<string, unknown>
    description?: string
  }
>(tools: T[], media: MediaAvailability): T[] {
  const jobs = media.imageUploads || media.videoUploads || media.imageGeneration
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value.map(visit).filter((entry) => entry !== undefined)
    if (!value || typeof value !== 'object') return value
    const object = value as Record<string, unknown>
    const properties = object.properties as
      | Record<string, { const?: string }>
      | undefined
    const command = properties?.type?.const
    if (
      !media.sources &&
      command &&
      ([...mediaCommandNames, 'card_starter_apply'] as string[]).includes(
        command
      )
    )
      return undefined
    if (properties?.source?.const === 'unsplash' && !media.unsplash)
      return undefined
    const kind = properties?.kind?.const
    if (
      (kind === 'image_upload' && !media.imageUploads) ||
      (kind === 'video_upload' && !media.videoUploads) ||
      (kind === 'image_generation' && !media.imageGeneration)
    )
      return undefined
    const result = Object.fromEntries(
      Object.entries(object).map(([key, entry]) => [key, visit(entry)])
    )
    if (
      properties?.kind &&
      Array.isArray((properties.kind as Record<string, unknown>).enum)
    ) {
      const kinds = (
        (properties.kind as Record<string, unknown>).enum as string[]
      ).filter(
        (kind) =>
          (kind !== 'image_upload' || media.imageUploads) &&
          (kind !== 'video_upload' || media.videoUploads)
      )
      if (!kinds.length) return undefined
      const projectedProperties = result.properties as Record<
        string,
        Record<string, unknown>
      >
      projectedProperties.kind.enum = kinds
    }
    return result
  }
  return tools
    .filter((tool) => {
      if (tool.name === 'journey_media_search') return media.sources
      if (tool.name.startsWith('journey_media_')) return jobs
      return true
    })
    .map((tool) => ({
      ...tool,
      inputSchema: visit(tool.inputSchema) as T['inputSchema'],
      description: [tool.description, mediaToolDescription(tool.name, media)]
        .filter(Boolean)
        .join(' ')
    }))
}
