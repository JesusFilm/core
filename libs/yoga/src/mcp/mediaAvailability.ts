import { z } from 'zod'

import {
  type MediaAvailability,
  mediaAvailability,
  unavailableMedia
} from './mediaAvailabilityContract'
import {
  type ReadTrust,
  boundedJson,
  fingerprint,
  internalSignature,
  sameSecret
} from './readContract'

export {
  type MediaAvailability,
  configuredMedia,
  mediaAvailability,
  unavailableMedia
} from './mediaAvailabilityContract'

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
