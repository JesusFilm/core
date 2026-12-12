import { VIDEO_CACHE_SECONDS, withCors } from './http'

export const NZ_BUCKET_URL = 'https://s3.jesusfilm.nz/prd-api-media-core/'

const FORWARDED_REQUEST_HEADERS = [
  'range',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'if-range'
]

const PASSED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'content-disposition',
  'content-encoding',
  'content-language'
]

/**
 * Statuses the NZ mirror may answer with and still be authoritative. Anything
 * else (403, 404, 5xx, ...) means the mirror cannot serve the key, so the
 * caller falls back to R2.
 */
const SERVABLE_STATUSES = [200, 206, 304, 412, 416]

/**
 * Serves `url`'s key from the NZ S3 mirror, or returns `null` when the mirror
 * threw or answered with a status the caller should fall back to R2 on.
 */
export async function fromNz(
  request: Request,
  url: URL
): Promise<Response | null> {
  const headers = new Headers()
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await fetch(NZ_BUCKET_URL + url.pathname.slice(1), {
      method: request.method,
      headers
    })
  } catch (error) {
    console.log({
      source: 'nz',
      outcome: 'error',
      path: url.pathname,
      error: String(error)
    })
    return null
  }

  if (!SERVABLE_STATUSES.includes(upstream.status)) {
    console.log({
      source: 'nz',
      outcome: 'fallback',
      status: upstream.status,
      path: url.pathname
    })
    return null
  }

  const out = new Headers()
  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value !== null) out.set(name, value)
  }
  // The mirror's Last-Modified is the date it copied the object; the original
  // modification time (seconds) travels in x-amz-meta-mtime.
  const mtime = Number(upstream.headers.get('x-amz-meta-mtime'))
  if (Number.isFinite(mtime) && mtime > 0) {
    out.set('last-modified', new Date(mtime * 1000).toUTCString())
  }
  out.set('cache-control', `max-age=${VIDEO_CACHE_SECONDS}`)
  out.set('x-media-source', 'nz')
  return new Response(upstream.body, {
    status: upstream.status,
    headers: withCors(out)
  })
}
