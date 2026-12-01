import { z } from 'zod'

export const mediaAvailability = z
  .object({
    state: z.enum(['disabled', 'configured', 'unavailable']),
    sources: z.boolean(),
    imageUploads: z.boolean(),
    videoUploads: z.boolean(),
    imageGeneration: z.boolean(),
    unsplash: z.boolean(),
    uploadTransport: z.enum(['disabled', 'staged-awaiting-10768'])
  })
  .strict()
  .refine((value) =>
    value.state === 'configured'
      ? value.sources &&
        ((!value.videoUploads && !value.imageGeneration) || value.imageUploads)
      : !value.sources &&
        !value.imageUploads &&
        !value.videoUploads &&
        !value.imageGeneration &&
        !value.unsplash
  )
export type MediaAvailability = z.infer<typeof mediaAvailability>

export function unavailableMedia(
  state: 'disabled' | 'unavailable'
): MediaAvailability {
  return {
    state,
    sources: false,
    imageUploads: false,
    videoUploads: false,
    imageGeneration: false,
    unsplash: false,
    uploadTransport: 'disabled'
  }
}

/** Configuration only. This never calls a provider or allocates work. */
export function configuredMedia(env: NodeJS.ProcessEnv): MediaAvailability {
  const names = [
    'MCP_MEDIA_ENABLED',
    'MCP_IMAGE_UPLOADS_ENABLED',
    'MCP_VIDEO_UPLOADS_ENABLED',
    'MCP_IMAGE_GENERATION_ENABLED'
  ] as const
  for (const name of names)
    if (env[name] !== undefined && !['true', 'false'].includes(env[name]))
      throw new Error('Invalid media enable configuration')
  const enabled = env.MCP_MEDIA_ENABLED === 'true'
  const uploads = env.MCP_IMAGE_UPLOADS_ENABLED === 'true'
  const videos = env.MCP_VIDEO_UPLOADS_ENABLED === 'true'
  const generation = env.MCP_IMAGE_GENERATION_ENABLED === 'true'
  if (
    (!enabled && (uploads || videos || generation)) ||
    (!uploads && (videos || generation))
  )
    throw new Error('Missing media job dependency')
  if (!enabled) return unavailableMedia('disabled')
  return {
    state: 'configured',
    sources: true,
    imageUploads: uploads,
    videoUploads: videos,
    imageGeneration: generation,
    unsplash: Boolean(env.UNSPLASH_ACCESS_KEY),
    uploadTransport: uploads ? 'staged-awaiting-10768' : 'disabled'
  }
}
