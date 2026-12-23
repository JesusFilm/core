const API_BASE_URL = 'http://api.arclight.org/v2/'

// Compared after dropping case and punctuation, so api_key matches apikey.
const CALLER_PARAMS = new Set([
  'accesstoken',
  'apikey',
  'apisessionid',
  'authorization',
  'token',
  'xapikey'
])

function isCallerParam(name: string): boolean {
  return CALLER_PARAMS.has(name.toLowerCase().replace(/[^a-z]/g, ''))
}

/**
 * Builds a `_links` href. Responses are cached and shared between callers, so
 * params that identify a caller, such as apiKey, are always left out.
 *
 * @param path - Path under /v2/ with no leading slash, or an absolute URL.
 * @param query - Query params to add.
 */
export function buildLinkHref(
  path: string,
  query: Record<string, string> = {}
): string {
  const url = new URL(path, API_BASE_URL)
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value)
  }
  for (const name of [...url.searchParams.keys()]) {
    if (isCallerParam(name)) url.searchParams.delete(name)
  }
  return url.toString()
}
