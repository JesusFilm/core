import { VIDEO, VIDEO_CACHE_SECONDS, notFound, withCors } from './http'
import { evaluatePreconditions, onlyIfHeaders } from './preconditions'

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

const R2_INVALID_RANGE_ERROR_CODE = 10039

function isR2InvalidRangeError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.endsWith(`(${R2_INVALID_RANGE_ERROR_CODE})`)
  )
}

function storageError(error: unknown, key: string): Response {
  if (isR2InvalidRangeError(error)) {
    return new Response(null, { status: 416, headers: withCors(new Headers()) })
  }
  console.log({ source: 'r2', outcome: 'error', key, error: String(error) })
  return new Response('Internal Server Error', {
    status: 500,
    headers: withCors(new Headers({ 'content-type': 'text/plain' }))
  })
}

function preconditionStatus(
  request: Request,
  object: R2Object
): 200 | 304 | 412 {
  const outcome = evaluatePreconditions(request.headers, object)
  if (outcome === 'not-modified') return 304
  if (outcome === 'failed') return 412
  return 200
}

async function head(
  request: Request,
  bucket: R2Bucket,
  key: string
): Promise<Response> {
  let object: R2Object | null
  try {
    object = await bucket.head(key)
  } catch (error) {
    return storageError(error, key)
  }
  if (object === null) return notFound()
  const headers = r2Headers(object, key)
  const status = preconditionStatus(request, object)
  if (status === 200) headers.set('content-length', String(object.size))
  return new Response(null, { status, headers })
}

/** Serves `key` from the bucket bound as `MEDIA`. */
export async function fromR2(
  request: Request,
  bucket: R2Bucket,
  key: string
): Promise<Response> {
  if (request.method === 'HEAD') return head(request, bucket, key)

  const useRange =
    request.headers.has('range') && !request.headers.has('if-range')

  let object: R2Object | R2ObjectBody | null
  try {
    object = await bucket.get(key, {
      range: useRange ? request.headers : undefined,
      onlyIf: onlyIfHeaders(request.headers)
    })
  } catch (error) {
    return storageError(error, key)
  }
  if (object === null) return notFound()

  const headers = r2Headers(object, key)
  if (!('body' in object)) {
    const status = preconditionStatus(request, object) === 304 ? 304 : 412
    return new Response(null, { status, headers })
  }

  if (useRange && object.range != null) {
    const { start, end } = byteRange(object.range, object.size)
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
    headers.set('content-length', String(end - start + 1))
    return new Response(object.body, { status: 206, headers })
  }

  headers.set('content-length', String(object.size))
  return new Response(object.body, { status: 200, headers })
}
