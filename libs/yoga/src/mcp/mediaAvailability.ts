import { z } from 'zod'

import {
  type ReadTrust,
  boundedJson,
  fingerprint,
  internalSignature,
  sameSecret
} from './readContract'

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
    if (env[name] !== undefined && !['true', 'false'].includes(env[name]!))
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

function trustBinding(trust: ReadTrust) {
  return fingerprint({
    issuer: trust.issuer,
    audience: trust.audience,
    environment: trust.environment,
    publicKey: {
      kty: trust.publicKey.kty,
      n: trust.publicKey.n,
      e: trust.publicKey.e
    }
  })
}

export function createMediaAvailabilityHandler(
  trust: ReadTrust,
  secret: string,
  availability: MediaAvailability
) {
  return async (request: Request): Promise<Response> => {
    const headers = { 'Cache-Control': 'private, no-store' }
    try {
      if (
        request.method !== 'POST' ||
        request.headers.has('authorization') ||
        request.headers.has('interop-token')
      )
        throw new Error('Denied')
      const body = z
        .object({ binding: z.string().length(64) })
        .strict()
        .parse(await boundedJson(new Response(request.body), 1024))
      if (
        body.binding !== trustBinding(trust) ||
        !sameSecret(
          request.headers.get('x-mcp-signature') ?? '',
          internalSignature('media-capabilities', JSON.stringify(body), secret)
        )
      )
        throw new Error('Denied')
      return Response.json(availability, { headers })
    } catch {
      return Response.json(
        { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
        { status: 403, headers }
      )
    }
  }
}

/** No cached allow. Failure removes optional capabilities, never content. */
export async function probeMediaAvailability(
  config: { url: string; internalSecret: string } | undefined,
  trust: ReadTrust
): Promise<MediaAvailability> {
  if (!config) return unavailableMedia('disabled')
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        const body = JSON.stringify({ binding: trustBinding(trust) })
        const response = await fetch(
          new URL('/mcp/media-capabilities', config.url),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-mcp-signature': internalSignature(
                'media-capabilities',
                body,
                config.internalSecret
              )
            },
            body,
            redirect: 'error',
            signal: controller.signal
          }
        )
        if (!response.ok) return unavailableMedia('unavailable')
        return mediaAvailability.parse(await boundedJson(response, 1024))
      })(),
      new Promise<MediaAvailability>((resolve) => {
        timer = setTimeout(() => {
          controller.abort()
          resolve(unavailableMedia('unavailable'))
        }, 250)
      })
    ])
  } catch {
    return unavailableMedia('unavailable')
  } finally {
    clearTimeout(timer)
  }
}
