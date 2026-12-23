import { VIDEO, notFound, withCors } from './http'
import { fromNz } from './nz'
import { fromR2 } from './r2'

const BACKUPS_PREFIX = 'backups/'

function isBlockedKey(key: string): boolean {
  return key === 'backups' || key.startsWith(BACKUPS_PREFIX)
}

export interface Env {
  /** api-media's R2 bucket (`prd-api-media-core` in prod). */
  MEDIA: R2Bucket
}

function preflight(request: Request): Response {
  const headers = withCors(
    new Headers({
      'access-control-allow-methods': 'GET, HEAD',
      'access-control-allow-headers':
        request.headers.get('access-control-request-headers') ?? '*',
      'access-control-max-age': '86400'
    })
  )
  return new Response(null, { status: 204, headers })
}

function methodNotAllowed(): Response {
  return new Response('Method Not Allowed', {
    status: 405,
    headers: withCors(new Headers({ allow: 'GET, HEAD, OPTIONS' }))
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return preflight(request)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return methodNotAllowed()
    }

    const url = new URL(request.url)
    let key: string
    try {
      key = decodeURIComponent(url.pathname.slice(1))
    } catch {
      return notFound()
    }
    if (key === '' || isBlockedKey(key)) return notFound()

    if (VIDEO.test(key)) {
      const response = await fromNz(request, url)
      if (response !== null) return response
    }
    return fromR2(request, env.MEDIA, key)
  }
} satisfies ExportedHandler<Env>
