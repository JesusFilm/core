import { env } from 'cloudflare:test'
import { type MockInstance, vi } from 'vitest'

import { NZ_BUCKET_URL } from './nz'

import worker, { type Env } from '.'

const bindings = env as unknown as Env

const ORIGIN = 'https://api-media-core.jesusfilm.org'

/** 26 bytes, so range arithmetic is easy to read. */
const BODY = 'abcdefghijklmnopqrstuvwxyz'
const SUBTITLE_KEY = 'subtitles/en/1_jf-0-0.srt'
const VIDEO_KEY = 'videos/1_jf-0-0/1_jf-0-0_529.mp4'
const SPACED_KEY = 'flags/ivory coast.png'
const CACHED_VIDEO_KEY = 'videos/cached.mov'

let fetchSpy: MockInstance<typeof fetch>
let logSpy: MockInstance<typeof console.log>

function call(
  path: string,
  init: RequestInit = {},
  testEnv: Env = bindings
): Promise<Response> {
  return worker.fetch(new Request(`${ORIGIN}${path}`, init), testEnv)
}

function expectCors(response: Response): void {
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  expect(response.headers.get('access-control-expose-headers')).toBe(
    'Access-Control-Allow-Origin,ETag'
  )
}

/** The single request the Worker made to the NZ mirror. */
function nzRequest(): { url: string; init: RequestInit } {
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const [input, init] = fetchSpy.mock.calls[0]
  const url = input instanceof Request ? input.url : input.toString()
  return { url, init: init ?? {} }
}

/** Reads a body as text without the runtime's non-text content-type warning. */
async function bodyText(response: Response): Promise<string> {
  return new TextDecoder().decode(await response.arrayBuffer())
}

function nzResponds(
  status: number,
  body: string | null = null,
  headers: Record<string, string> = {}
): void {
  fetchSpy.mockResolvedValueOnce(new Response(body, { status, headers }))
}

describe('api-media-core-edge', () => {
  beforeAll(async () => {
    await bindings.MEDIA.put(SUBTITLE_KEY, BODY, {
      httpMetadata: { contentType: 'application/x-subrip' }
    })
    await bindings.MEDIA.put(VIDEO_KEY, BODY, {
      httpMetadata: { contentType: 'video/mp4' }
    })
    await bindings.MEDIA.put(SPACED_KEY, BODY, {
      httpMetadata: { contentType: 'image/png' }
    })
    await bindings.MEDIA.put(CACHED_VIDEO_KEY, BODY, {
      httpMetadata: { contentType: 'video/quicktime', cacheControl: 'no-store' }
    })
  })

  beforeEach(() => {
    // Nothing may reach the network: every NZ answer is queued per test.
    fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected fetch'))
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('methods', () => {
    it('answers an OPTIONS preflight with 204 and echoes the requested headers', async () => {
      const response = await call(`/${VIDEO_KEY}`, {
        method: 'OPTIONS',
        headers: { 'access-control-request-headers': 'range, if-none-match' }
      })

      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-methods')).toBe(
        'GET, HEAD'
      )
      expect(response.headers.get('access-control-allow-headers')).toBe(
        'range, if-none-match'
      )
      expect(response.headers.get('access-control-max-age')).toBe('86400')
      expectCors(response)
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('allows any header on a preflight that names none', async () => {
      const response = await call(`/${SUBTITLE_KEY}`, { method: 'OPTIONS' })

      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-headers')).toBe('*')
      expectCors(response)
    })

    it.each(['POST', 'PUT', 'DELETE', 'PATCH'])(
      'rejects %s with 405',
      async (method) => {
        const response = await call(`/${VIDEO_KEY}`, { method })

        expect(response.status).toBe(405)
        expect(response.headers.get('allow')).toBe('GET, HEAD, OPTIONS')
        expect(await bodyText(response)).toBe('Method Not Allowed')
        expectCors(response)
        expect(fetchSpy).not.toHaveBeenCalled()
      }
    )
  })

  describe('keys', () => {
    it('answers 404 for a path that is not valid percent-encoding', async () => {
      const response = await call('/subtitles/%E0%A4%A.srt')

      expect(response.status).toBe(404)
      expect(await bodyText(response)).toBe('Not Found')
      expectCors(response)
    })

    it('answers 404 for the bare root', async () => {
      const response = await call('/')

      expect(response.status).toBe(404)
      expectCors(response)
    })

    it('decodes the path into the R2 key', async () => {
      const response = await call('/flags/ivory%20coast.png')

      expect(response.status).toBe(200)
      expect(await bodyText(response)).toBe(BODY)
    })

    it('answers 404 for a key missing from R2', async () => {
      const response = await call('/subtitles/missing.vtt')

      expect(response.status).toBe(404)
      expectCors(response)
    })
  })

  describe('video from the NZ mirror', () => {
    it('serves a video from NZ, forwarding only range and conditional headers', async () => {
      nzResponds(200, BODY, {
        'content-type': 'video/mp4',
        'content-length': '26',
        'accept-ranges': 'bytes',
        etag: '"nz-etag"',
        'last-modified': 'Thu, 03 Dec 2026 10:00:00 GMT',
        'x-amz-meta-mtime': '1700000000',
        'x-amz-request-id': 'dropped',
        'cache-control': 'no-store',
        server: 'VersityGW'
      })

      const response = await call(`/${VIDEO_KEY}`, {
        headers: {
          range: 'bytes=0-',
          'if-none-match': '"x"',
          'if-match': '"y"',
          'if-modified-since': 'Mon, 01 Jan 2024 00:00:00 GMT',
          'if-unmodified-since': 'Mon, 01 Jan 2024 00:00:00 GMT',
          'if-range': '"z"',
          authorization: 'Bearer secret',
          cookie: 'a=b',
          'user-agent': 'test'
        }
      })

      const { url, init } = nzRequest()
      expect(url).toBe(`${NZ_BUCKET_URL}${VIDEO_KEY}`)
      expect(init.method).toBe('GET')
      expect(Object.fromEntries(new Headers(init.headers).entries())).toEqual({
        range: 'bytes=0-',
        'if-none-match': '"x"',
        'if-match': '"y"',
        'if-modified-since': 'Mon, 01 Jan 2024 00:00:00 GMT',
        'if-unmodified-since': 'Mon, 01 Jan 2024 00:00:00 GMT',
        'if-range': '"z"'
      })

      expect(response.status).toBe(200)
      expect(await bodyText(response)).toBe(BODY)
      expect(Object.fromEntries(response.headers.entries())).toEqual({
        'content-type': 'video/mp4',
        'content-length': '26',
        'accept-ranges': 'bytes',
        etag: '"nz-etag"',
        // From x-amz-meta-mtime, not the mirror's copy date.
        'last-modified': new Date(1700000000 * 1000).toUTCString(),
        'cache-control': 'max-age=14400',
        'x-media-source': 'nz',
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Access-Control-Allow-Origin,ETag'
      })
    })

    it.each(['mp4', 'MP4', 'mov', 'Mov', 'm4v', 'M4V'])(
      'treats .%s as video',
      async (extension) => {
        nzResponds(200, BODY)

        const response = await call(`/videos/a.${extension}`)

        expect(nzRequest().url).toBe(`${NZ_BUCKET_URL}videos/a.${extension}`)
        expect(response.headers.get('x-media-source')).toBe('nz')
      }
    )

    it('passes the still-encoded path to NZ', async () => {
      nzResponds(200, BODY)

      await call('/videos/with%20space.mp4')

      expect(nzRequest().url).toBe(`${NZ_BUCKET_URL}videos/with%20space.mp4`)
    })

    it('keeps the mirror Last-Modified when x-amz-meta-mtime is missing or invalid', async () => {
      const mirrorDate = 'Thu, 03 Dec 2026 10:00:00 GMT'
      nzResponds(200, BODY, { 'last-modified': mirrorDate })
      nzResponds(200, BODY, {
        'last-modified': mirrorDate,
        'x-amz-meta-mtime': 'nope'
      })
      nzResponds(200, BODY, {
        'last-modified': mirrorDate,
        'x-amz-meta-mtime': '0'
      })

      for (let i = 0; i < 3; i++) {
        const response = await call(`/${VIDEO_KEY}`)
        expect(response.headers.get('last-modified')).toBe(mirrorDate)
      }
    })

    it('passes a 206 through with its content-range', async () => {
      nzResponds(206, 'cdef', {
        'content-range': 'bytes 2-5/26',
        'content-length': '4'
      })

      const response = await call(`/${VIDEO_KEY}`, {
        headers: { range: 'bytes=2-5' }
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 2-5/26')
      expect(response.headers.get('content-length')).toBe('4')
      expect(await bodyText(response)).toBe('cdef')
      expectCors(response)
    })

    it.each([304, 412, 416])(
      'passes a %i through without R2',
      async (status) => {
        nzResponds(status)

        const response = await call(`/${VIDEO_KEY}`)

        expect(response.status).toBe(status)
        expect(response.headers.get('x-media-source')).toBe('nz')
        expectCors(response)
        expect(logSpy).not.toHaveBeenCalled()
      }
    )

    it('sends HEAD to NZ as HEAD', async () => {
      nzResponds(200, null, { 'content-length': '26' })

      const response = await call(`/${VIDEO_KEY}`, { method: 'HEAD' })

      expect(nzRequest().init.method).toBe('HEAD')
      expect(response.status).toBe(200)
      expect(response.headers.get('content-length')).toBe('26')
      expect(response.headers.get('x-media-source')).toBe('nz')
      expectCors(response)
    })
  })

  describe('video falling back to R2', () => {
    it.each([400, 403, 404, 500, 502, 503])(
      'falls back to R2 and logs when NZ answers %i',
      async (status) => {
        nzResponds(status, 'nope')

        const response = await call(`/${VIDEO_KEY}`)

        expect(response.status).toBe(200)
        expect(response.headers.get('x-media-source')).toBe('r2')
        expect(response.headers.get('content-type')).toBe('video/mp4')
        expect(await bodyText(response)).toBe(BODY)
        expectCors(response)
        expect(logSpy).toHaveBeenCalledWith({
          source: 'nz',
          outcome: 'fallback',
          status,
          path: `/${VIDEO_KEY}`
        })
      }
    )

    it('falls back to R2 and logs when the NZ fetch throws', async () => {
      fetchSpy.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))

      const response = await call(`/${VIDEO_KEY}`)

      expect(response.status).toBe(200)
      expect(response.headers.get('x-media-source')).toBe('r2')
      expectCors(response)
      expect(logSpy).toHaveBeenCalledWith({
        source: 'nz',
        outcome: 'error',
        path: `/${VIDEO_KEY}`,
        error: 'Error: connect ECONNREFUSED'
      })
    })

    it('gives a fallen-back video the video cache-control', async () => {
      nzResponds(404)

      const response = await call(`/${VIDEO_KEY}`)

      expect(response.headers.get('cache-control')).toBe('max-age=14400')
    })

    it('keeps cache-control stored on the R2 object', async () => {
      nzResponds(404)

      const response = await call(`/${CACHED_VIDEO_KEY}`)

      expect(response.headers.get('cache-control')).toBe('no-store')
    })

    it('answers 404 when the video is in neither store', async () => {
      nzResponds(404)

      const response = await call('/videos/missing.mp4')

      expect(response.status).toBe(404)
      expectCors(response)
    })

    it('applies the range on the R2 fallback', async () => {
      nzResponds(500)

      const response = await call(`/${VIDEO_KEY}`, {
        headers: { range: 'bytes=-3' }
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 23-25/26')
      expect(await bodyText(response)).toBe('xyz')
    })
  })

  describe('everything else from R2', () => {
    it.each([
      SUBTITLE_KEY,
      'subtitles/en/1_jf-0-0.vtt',
      'audiopreview/529.aac',
      'backups/languages-backup.sql.gz'
    ])('never asks NZ for %s', async (key) => {
      await call(`/${key}`)

      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('serves a whole object with its R2 metadata', async () => {
      const object = await bindings.MEDIA.head(SUBTITLE_KEY)

      const response = await call(`/${SUBTITLE_KEY}`)

      expect(response.status).toBe(200)
      expect(await bodyText(response)).toBe(BODY)
      expect(Object.fromEntries(response.headers.entries())).toEqual({
        'content-type': 'application/x-subrip',
        'content-length': '26',
        etag: object?.httpEtag,
        'last-modified': object?.uploaded.toUTCString(),
        'accept-ranges': 'bytes',
        'x-media-source': 'r2',
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Access-Control-Allow-Origin,ETag'
      })
    })

    it('answers HEAD from R2 metadata without a body', async () => {
      const response = await call(`/${SUBTITLE_KEY}`, { method: 'HEAD' })

      expect(response.status).toBe(200)
      expect(response.headers.get('content-length')).toBe('26')
      expect(response.headers.get('content-type')).toBe('application/x-subrip')
      expect(response.headers.get('x-media-source')).toBe('r2')
      expect(response.body).toBeNull()
      expectCors(response)
    })

    it('answers HEAD for a missing key with 404', async () => {
      const response = await call('/subtitles/missing.srt', { method: 'HEAD' })

      expect(response.status).toBe(404)
      expectCors(response)
    })

    describe('ranges', () => {
      it.each([
        ['offset and length', 'bytes=2-5', 'bytes 2-5/26', 'cdef'],
        ['offset only', 'bytes=20-', 'bytes 20-25/26', 'uvwxyz'],
        ['suffix', 'bytes=-4', 'bytes 22-25/26', 'wxyz'],
        ['suffix longer than the object', 'bytes=-100', 'bytes 0-25/26', BODY],
        ['end past the object', 'bytes=24-100', 'bytes 24-25/26', 'yz'],
        ['the first byte', 'bytes=0-0', 'bytes 0-0/26', 'a']
      ])('answers %s with 206', async (_name, range, contentRange, body) => {
        const response = await call(`/${SUBTITLE_KEY}`, { headers: { range } })

        expect(response.status).toBe(206)
        expect(response.headers.get('content-range')).toBe(contentRange)
        expect(response.headers.get('content-length')).toBe(String(body.length))
        expect(await bodyText(response)).toBe(body)
        expectCors(response)
      })

      // Production R2 throws on an unsatisfiable range (verified live: 416);
      // the local simulator returns the whole object instead, so stub the throw.
      it('answers 416 when R2 rejects the range', async () => {
        vi.spyOn(bindings.MEDIA, 'get').mockRejectedValueOnce(
          new Error('get: The requested range is not satisfiable (10039)')
        )

        const response = await call(`/${SUBTITLE_KEY}`, {
          headers: { range: 'bytes=100-200' }
        })

        expect(response.status).toBe(416)
        expect(response.body).toBeNull()
        expectCors(response)
      })

      // Production R2 can return a range whose `suffix` key is present but
      // undefined; checking for the key gave `bytes NaN-...`.
      it('reads an R2 range whose suffix key is present but undefined', async () => {
        const object = await bindings.MEDIA.get(SUBTITLE_KEY, {
          range: { offset: 2, length: 4 }
        })
        if (object === null) throw new Error('fixture missing')
        Object.defineProperty(object, 'range', {
          value: { offset: 2, length: 4, suffix: undefined }
        })
        vi.spyOn(bindings.MEDIA, 'get').mockResolvedValueOnce(object)

        const response = await call(`/${SUBTITLE_KEY}`, {
          headers: { range: 'bytes=2-5' }
        })

        expect(response.status).toBe(206)
        expect(response.headers.get('content-range')).toBe('bytes 2-5/26')
        expect(response.headers.get('content-length')).toBe('4')
        expect(await bodyText(response)).toBe('cdef')
      })
    })

    describe('conditional requests', () => {
      const FUTURE = 'Fri, 01 Jan 2100 00:00:00 GMT'
      const PAST = 'Mon, 01 Jan 2001 00:00:00 GMT'

      let etag: string

      beforeAll(async () => {
        const object = await bindings.MEDIA.head(SUBTITLE_KEY)
        if (object === null) throw new Error('fixture missing')
        etag = object.httpEtag
      })

      const cases: Array<
        [string, (current: string) => Record<string, string>, number]
      > = [
        ['a matching If-None-Match', (e) => ({ 'if-none-match': e }), 304],
        [
          'a weak matching If-None-Match',
          (e) => ({ 'if-none-match': `W/${e}` }),
          304
        ],
        ['If-None-Match: *', () => ({ 'if-none-match': '*' }), 304],
        [
          'a later If-Modified-Since',
          () => ({ 'if-modified-since': FUTURE }),
          304
        ],
        ['a failed If-Match', () => ({ 'if-match': '"not-the-etag"' }), 412],
        [
          'an earlier If-Unmodified-Since',
          () => ({ 'if-unmodified-since': PAST }),
          412
        ],
        // If-Match is evaluated first: its failure is a 412 even when
        // If-None-Match is also present (previously answered 304).
        [
          'a failed If-Match with a non-matching If-None-Match',
          () => ({ 'if-match': '"old"', 'if-none-match': '"old"' }),
          412
        ],
        [
          'a passing If-Match with a matching If-None-Match',
          (e) => ({ 'if-match': e, 'if-none-match': e }),
          304
        ],
        // A date condition is ignored when its entity-tag counterpart is sent.
        [
          'a passing If-Match with an earlier If-Unmodified-Since',
          (e) => ({ 'if-match': e, 'if-unmodified-since': PAST }),
          200
        ],
        [
          'a non-matching If-None-Match with a later If-Modified-Since',
          () => ({ 'if-none-match': '"stale"', 'if-modified-since': FUTURE }),
          200
        ],
        [
          'a non-matching If-None-Match',
          () => ({ 'if-none-match': '"stale"' }),
          200
        ],
        [
          'an earlier If-Modified-Since',
          () => ({ 'if-modified-since': PAST }),
          200
        ],
        // Not HTTP-dates, so ignored rather than evaluated.
        [
          'an ISO 8601 If-Unmodified-Since',
          () => ({ 'if-unmodified-since': '2001-01-01' }),
          200
        ],
        [
          'an ISO 8601 If-Modified-Since',
          () => ({ 'if-modified-since': '2100-01-01' }),
          200
        ]
      ]

      describe.each(['GET', 'HEAD'])('%s', (method) => {
        it.each(cases)('answers %s with %i', async (_name, headers, status) => {
          const response = await call(`/${SUBTITLE_KEY}`, {
            method,
            headers: headers(etag)
          })

          expect(response.status).toBe(status)
          expect(response.headers.get('etag')).toBe(etag)
          expectCors(response)
          if (status === 200 && method === 'GET') {
            expect(await bodyText(response)).toBe(BODY)
          } else {
            expect(response.body).toBeNull()
          }
        })
      })
    })

    describe('If-Range', () => {
      // R2 does not evaluate If-Range, so Range is ignored whenever it is sent.
      it.each([
        ['matching', (e: string) => e],
        ['stale', () => '"stale"']
      ])(
        'answers a Range with a %s If-Range with the whole object',
        async (_name, ifRange) => {
          const object = await bindings.MEDIA.head(SUBTITLE_KEY)
          if (object === null) throw new Error('fixture missing')

          const response = await call(`/${SUBTITLE_KEY}`, {
            headers: {
              range: 'bytes=2-5',
              'if-range': ifRange(object.httpEtag)
            }
          })

          expect(response.status).toBe(200)
          expect(response.headers.get('content-range')).toBeNull()
          expect(response.headers.get('content-length')).toBe('26')
          expect(await bodyText(response)).toBe(BODY)
          expectCors(response)
        }
      )

      it('still applies the other conditions', async () => {
        const object = await bindings.MEDIA.head(SUBTITLE_KEY)
        if (object === null) throw new Error('fixture missing')

        const response = await call(`/${SUBTITLE_KEY}`, {
          headers: {
            range: 'bytes=2-5',
            'if-range': object.httpEtag,
            'if-none-match': object.httpEtag
          }
        })

        expect(response.status).toBe(304)
        expect(response.body).toBeNull()
        expectCors(response)
      })
    })

    it('answers a HEAD with a Range from metadata with 200', async () => {
      const response = await call(`/${SUBTITLE_KEY}`, {
        method: 'HEAD',
        headers: { range: 'bytes=2-5' }
      })

      expect(response.status).toBe(200)
      expect(response.headers.get('content-range')).toBeNull()
      expect(response.headers.get('content-length')).toBe('26')
      expectCors(response)
    })

    describe('storage errors', () => {
      it('answers any other R2 GET failure with 500 and logs it', async () => {
        vi.spyOn(bindings.MEDIA, 'get').mockRejectedValueOnce(
          new Error('get: We encountered an internal error (10001)')
        )

        const response = await call(`/${SUBTITLE_KEY}`, {
          headers: { range: 'bytes=2-5' }
        })

        expect(response.status).toBe(500)
        expectCors(response)
        expect(logSpy).toHaveBeenCalledWith({
          source: 'r2',
          outcome: 'error',
          key: SUBTITLE_KEY,
          error: 'Error: get: We encountered an internal error (10001)'
        })
      })

      it('answers an R2 HEAD failure with 500', async () => {
        vi.spyOn(bindings.MEDIA, 'head').mockRejectedValueOnce(
          new Error('head: We encountered an internal error (10001)')
        )

        const response = await call(`/${SUBTITLE_KEY}`, { method: 'HEAD' })

        expect(response.status).toBe(500)
        expectCors(response)
      })
    })
  })
})
