import { VIDEO, VIDEO_CACHE_SECONDS, notFound, withCors } from './http'

/**
 * R2's `range` with every field optional. R2 can hand back a range whose
 * `suffix` key is present but `undefined`, so callers must compare the values,
 * never test for the keys (`'suffix' in range` yields `bytes NaN-...`).
 */
export interface LooseRange {
  offset?: number
  length?: number
  suffix?: number
}

export interface ByteRange {
  start: number
  end: number
}

export function byteRange(range: LooseRange, size: number): ByteRange {
  if (range.suffix !== undefined) {
    return { start: Math.max(size - range.suffix, 0), end: size - 1 }
  }
  const start = range.offset ?? 0
  const end = range.length !== undefined ? start + range.length - 1 : size - 1
  return { start, end: Math.min(end, size - 1) }
}

function r2Headers(object: R2Object, key: string): Headers {
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('last-modified', object.uploaded.toUTCString())
  headers.set('accept-ranges', 'bytes')
  if (VIDEO.test(key) && !headers.has('cache-control')) {
    headers.set('cache-control', `max-age=${VIDEO_CACHE_SECONDS}`)
  }
  headers.set('x-media-source', 'r2')
  return withCors(headers)
}

/** Serves `key` from the bucket bound as `MEDIA`. */
export async function fromR2(
  request: Request,
  bucket: R2Bucket,
  key: string
): Promise<Response> {
  if (request.method === 'HEAD') {
    const object = await bucket.head(key)
    if (object === null) return notFound()
    const headers = r2Headers(object, key)
    headers.set('content-length', String(object.size))
    return new Response(null, { status: 200, headers })
  }

  let object: R2Object | R2ObjectBody | null
  try {
    object = await bucket.get(key, {
      range: request.headers,
      onlyIf: request.headers
    })
  } catch {
    // R2 throws on a range it cannot satisfy.
    return new Response(null, { status: 416, headers: withCors(new Headers()) })
  }
  if (object === null) return notFound()

  const headers = r2Headers(object, key)
  // R2 returns the object without a body when an `onlyIf` precondition fails.
  if (!('body' in object)) {
    const conditional =
      request.headers.has('if-none-match') ||
      request.headers.has('if-modified-since')
    return new Response(null, { status: conditional ? 304 : 412, headers })
  }

  // R2's own public domain ignores Range on objects over 1 GB and answers 200
  // with the whole file; this always answers a satisfiable Range with a 206.
  if (object.range != null && request.headers.has('range')) {
    const { start, end } = byteRange(object.range, object.size)
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
    headers.set('content-length', String(end - start + 1))
    return new Response(object.body, { status: 206, headers })
  }

  headers.set('content-length', String(object.size))
  return new Response(object.body, { status: 200, headers })
}
