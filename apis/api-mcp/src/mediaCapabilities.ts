import { mediaCommandNames } from '@core/yoga/mcp/mediaContract'
import {
  type MediaAvailability,
  mediaAvailability,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'

export function readMediaAvailability(data: unknown): MediaAvailability {
  const parsed = mediaAvailability.safeParse(data)
  return parsed.success ? parsed.data : unavailableMedia('unavailable')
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
      description:
        tool.description +
        (tool.name === 'journey_edit'
          ? ` Media participant: ${media.state}. Only advertised media alternatives are configured. Provider operation and current access are checked on use.`
          : '')
    }))
}
