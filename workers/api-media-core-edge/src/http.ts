/** Video keys; these are served from the NZ mirror, everything else from R2. */
export const VIDEO = /\.(mp4|mov|m4v)$/i

export const VIDEO_CACHE_SECONDS = 14400

export function withCors(headers: Headers): Headers {
  headers.set('access-control-allow-origin', '*')
  headers.set(
    'access-control-expose-headers',
    'Access-Control-Allow-Origin,ETag'
  )
  return headers
}

export function notFound(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: withCors(new Headers({ 'content-type': 'text/plain' }))
  })
}
