import { z } from 'zod'

import type { AuthoringFeature } from '@core/yoga/mcp/authoringContract'
import {
  type MediaAvailability,
  mediaAvailability,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import { mediaCommandNames } from '@core/yoga/mcp/mediaContract'
import { mediaStatusInput } from '@core/yoga/mcp/mediaJobContract'

import { availableMediaSlot } from './authoringCapabilities'

export function readMediaAvailability(data: unknown): MediaAvailability {
  const parsed = mediaAvailability.safeParse(data)
  return parsed.success ? parsed.data : unavailableMedia('unavailable')
}

function mediaEditDescription(
  media: MediaAvailability,
  features: AuthoringFeature[]
): string {
  const mediaLibraryEnabled = features.includes('mediaLibrary')
  const canSearchImages = mediaLibraryEnabled || media.unsplash
  const imageExampleSource = mediaLibraryEnabled
    ? { source: 'library', id: 'approved-image-id' }
    : media.unsplash
      ? { source: 'unsplash', id: 'approved-image-id' }
      : media.imageUploads || media.imageGeneration
        ? {
            source: 'upload',
            jobId: '11111111-1111-4111-8111-111111111111'
          }
        : undefined
  const imageSourceJson = JSON.stringify(imageExampleSource)
  const imageExampleGuidance =
    imageExampleSource?.source === 'upload'
      ? 'Image examples use the jobId from a completed authorized image upload' +
        (media.imageGeneration ? ' or explicitly requested generation. ' : '. ')
      : ''
  return (
    'Media commands: ' +
    mediaCommandNames.join(', ') +
    '. image_set preserves omitted metadata and focal fields. image_source_clear retains an ordinary Image. video_source_clear retains an ordinary Video and its playback preferences and layout while clearing the source and owned poster. media_slot_set and media_slot_clear own ' +
    ['cover', 'poster', 'poll', 'logo', 'social']
      .filter((slot) => availableMediaSlot(slot, features))
      .join('/') +
    ' references and their children, retaining shared provider assets. video_source_set attaches a catalog video variant, canonical YouTube ID or ready Mux ID and can set playback in the same command. video_settings_set enforces fit, timing, captions and background restrictions. ' +
    'card_starter_apply fills an empty existing Card or a Card created by step_add in the same batch. Supply a unique key prefix and one of video, intro, poll, form, quote or cta with an authorized ready source. Use the recipe’s named text fields to replace sample text. Button and poll routes start empty. The entire starter is one saved edit. ' +
    'Attach an authorized ready direct upload by Mux ID with source: "mux" and videoId when it belongs to the current connection and journey. ' +
    (mediaLibraryEnabled
      ? 'Other ready Mux media can be selected from journey_media_search. '
      : 'Mux search and ordinary Mux selection are unavailable. ') +
    (canSearchImages
      ? 'For social-preview fill-in, use journey_media_search to choose a suitable already available image permitted by this connection. Set it through media_slot_set with target: {slot: "social"} only when settings.primaryImageBlockId is null. Preserve any existing social image. '
      : '') +
    'Media placement: ' +
    (canSearchImages
      ? 'When planning a new non-video Card, including a question, choice or ending, look for a relevant existing image using journey_media_search. Use a suitable authorized image as the Card cover by default, even when the user does not mention images. '
      : 'Use a suitable authorized ready upload as a Card image when already available; otherwise use a plain background. ') +
    'Apply this to a single Card or new Cards across a whole journey. Estimate the full Card height on mobile, including copy, spacing, navigation and controls. Use Contained for a recognizable cover up to about one mobile screen, Expanded for a blurred backdrop on taller cards up to about two screens, and a plain background beyond that. Use plain if no suitable image keeps the content readable. Honor explicit choices and preserve existing covers and layouts during unrelated edits. Contained uses fullscreen: false and Expanded uses fullscreen: true. Both cover layouts use the Card cover slot through media_slot_set, and both can crop the cover. This is Card layout, not a per-image object-fit switch. Choose an image and treatment that keep text and controls readable at narrow and wide widths. For a new Card with a plain background, no cover write is needed. Use a standalone image when a cover would blur or crop details viewers need to see, such as a face or diagram. Create an Image placeholder with block_add or step_add, then use image_set with useful alt text. Keep the Card cover, journey social-share image and Video-owned video poster separate: target.slot is cover with a Card owner, social with no owner, or poster with a Video owner. ' +
    'Use a Card cover video for short ambient motion behind readable foreground content and navigation. Supported cover playback requires Contained with Card fullscreen: false, autoplay: true and muted: true, subtitleLanguageId: null and showGeneratedSubtitles: false. If the user explicitly chose Expanded, explain that background video requires Contained and ask before changing the layout. When choosing the design yourself, select Contained and attach the video cover together in one journey_edit batch. Viewers must understand the Card and be able to continue without sound or waiting for video completion. For a clip the viewer should watch, make a standalone video the only foreground content on its Card in either Expanded or Contained layout. Prefer a new video-only Card before or after the related content, unless the user wants to replace the existing Card. To replace a Card with standalone video, clear its other foreground blocks in the same save. Put supporting copy and buttons on another Card. Attach the clip with video_source_set and use step_default_set to connect its Step to the intended next Step. Creating the foreground video or setting its Step successor defaults playback-end navigation to that successor when no action is set. An explicit action_set, including a clear, takes precedence. Preserve existing explicit end actions unless the user requests a change. ' +
    `Placement examples use existing Cards and Image/Video placeholders. Replace illustrative IDs with IDs from journey_read and permitted ready sources from journey_media_search. ${imageExampleGuidance}Each JSON array is the commands field of one current-revision journey_edit batch. ${mediaLibraryEnabled ? 'The cover image pair uses the same approved library image.' : ''}
${
  imageExampleSource
    ? `
Contained cover for up to one mobile screen, with the image alongside readable content:
\`\`\`json
[{"type":"card_set","blockId":"contained-card-id","fullscreen":false},{"type":"media_slot_set","target":{"slot":"cover","owner":{"id":"contained-card-id"}},"media":{"kind":"image","source":${imageSourceJson}}}]
\`\`\`
Expanded cover for one to two mobile screens, with a blurred image behind the content:
\`\`\`json
[{"type":"card_set","blockId":"expanded-card-id","fullscreen":true},{"type":"media_slot_set","target":{"slot":"cover","owner":{"id":"expanded-card-id"}},"media":{"kind":"image","source":${imageSourceJson}}}]
\`\`\`
`
    : ''
}
Plain background for over two mobile screens. Start without a cover and set a solid color:
\`\`\`json
[{"type":"card_set","blockId":"plain-card-id","backgroundColor":"#ffffff"}]
\`\`\`
${
  imageExampleSource
    ? `Standalone image for understanding a diagram, with alt text tailored to the actual image:
\`\`\`json
[{"type":"image_set","block":{"id":"image-block-id"},"source":${imageSourceJson},"alt":"Diagram of the four laws, numbered in reading order"}]
\`\`\`
`
    : ''
}
Ambient cover video behind copy and a Continue button that works immediately:
\`\`\`json
[{"type":"card_set","blockId":"ambient-card-id","fullscreen":false},{"type":"media_slot_set","target":{"slot":"cover","owner":{"id":"ambient-card-id"}},"media":{"kind":"video","source":{"source":"internal","videoId":"clip-id","languageId":"529"},"settings":{"autoplay":true,"muted":true,"subtitleLanguageId":null,"showGeneratedSubtitles":false}}}]
\`\`\`
Standalone video, the only foreground content on its Card, with a default next Step at playback end:
\`\`\`json
[{"type":"card_set","blockId":"watch-card-id","fullscreen":true},{"type":"video_source_set","block":{"id":"video-block-id"},"source":{"source":"internal","videoId":"clip-id","languageId":"529"}},{"type":"step_default_set","step":{"id":"watch-step-id"},"destination":{"id":"next-step-id"}}]
\`\`\`
`
  )
}

function mediaToolDescription(
  name: string,
  media: MediaAvailability,
  features: AuthoringFeature[]
): string {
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
      return `Resolve Jesus Film Watch links with source: "internal" and watchUrl for the exact video and language. For other Jesus Film videos, search the internal catalog by title and verify the variant. Use source: "languages" with videoId for video variants or query for Journey language names and codes. Other sources include ${[
        features.includes('mediaLibrary') ? 'image library/history' : '',
        'YouTube',
        features.includes('mediaLibrary') ? 'ready Mux media' : '',
        media.unsplash ? 'Unsplash' : ''
      ]
        .filter(Boolean)
        .join(', ')}. ${allocationGuidance}`.trim()
    case 'journey_edit':
      return [
        media.sources ? mediaEditDescription(media, features) : '',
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
        media.imageUploads
          ? 'If the Cloudflare direct image transfer returns HTTP 415, immediately call journey_media_report_failure with this journeyId, jobId and httpStatus: 415, then stop polling that rejected attempt. Retry with a valid image and a new allocation. Do not report uncertain transfers or other statuses.'
          : '',
        media.imageUploads || media.videoUploads
          ? 'Supply a file manifest. Allocation uses the ordinary Admin Media GraphQL operations through Gateway. Send bytes directly to the returned provider upload URL, using multipart field file for Images or UpChunk/PUT for Mux. Keep the capability URL out of chat and logs. Poll journey_media_status with the returned jobId and mediaKind as kind for provider-confirmed readiness, then attach separately. Provider defaults govern expiry and client transfer retry. File manifest limits are client input validation, not server byte enforcement.'
          : ''
      ]
        .filter(Boolean)
        .join(' ')
    case 'journey_media_status':
      return [
        media.imageUploads || media.videoUploads
          ? 'For file uploads, supply jobId and kind from allocation. Poll for provider-confirmed readiness under the originating connection and journey. Failed or unfinished transfers cannot attach.'
          : '',
        media.imageGeneration
          ? 'For generated images omit kind. Set resume: true only to explicitly queue the same unsent generation after an authority interruption or request an immediate observation. Background generation observations use persistent backoff and return nextObservationAt; operationsRequired flags unresolved work after 24 hours. Unknown generation outcomes may be unretrievable; never repeat provider creation. Prompts are private and are never returned.'
          : '',
        'A ready asset needs a separate current-revision journey_edit image_set, video_source_set or media_slot_set save and its own undo step.'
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
>(
  tools: T[],
  media: MediaAvailability,
  features: AuthoringFeature[] = []
): T[] {
  const jobs = media.imageUploads || media.videoUploads || media.imageGeneration
  const visit = (value: unknown, toolName: string): unknown => {
    if (Array.isArray(value))
      return value
        .map((entry) => visit(entry, toolName))
        .filter((entry) => entry !== undefined)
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
    const source = properties?.source?.const
    if (source === 'unsplash' && !media.unsplash) return undefined
    if (
      !features.includes('mediaLibrary') &&
      (source === 'library' ||
        source === 'history' ||
        (source === 'mux' && toolName === 'journey_media_search'))
    )
      return undefined
    const kind = properties?.kind?.const
    if (
      (kind === 'image_upload' && !media.imageUploads) ||
      (kind === 'video_upload' && !media.videoUploads) ||
      (kind === 'image_generation' && !media.imageGeneration)
    )
      return undefined
    const result = Object.fromEntries(
      Object.entries(object).map(([key, entry]) => [
        key,
        visit(entry, toolName)
      ])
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
      if (tool.name === 'journey_media_report_failure')
        return media.imageUploads
      if (tool.name === 'journey_media_cancel') return media.imageGeneration
      if (tool.name.startsWith('journey_media_')) return jobs
      return true
    })
    .map((tool) => ({
      ...tool,
      inputSchema: (tool.name === 'journey_media_status'
        ? {
            ...z.toJSONSchema(mediaStatusInput(media), { io: 'input' }),
            type: 'object'
          }
        : visit(tool.inputSchema, tool.name)) as T['inputSchema'],
      description: [
        tool.description,
        mediaToolDescription(tool.name, media, features)
      ]
        .filter(Boolean)
        .join(' ')
    }))
}
