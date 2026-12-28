import { SPECIAL_API_KEY } from './downloadHelpers'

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

type QueryValue = string | number | readonly string[] | null | undefined

/**
 * Builds a `_links` href. Responses are cached and shared between callers, so
 * params that identify a caller, such as apiKey, are always left out of
 * `query`. In a cached response, pass only values that are in its cache key.
 *
 * @param path - Path under /v2/ with no leading slash.
 * @param query - Query params to add. Lists are joined with commas. Missing
 *   values and empty lists are left out, but an empty string is kept.
 * @param options.distroDownloads - Adds the one fixed key that selects distro
 *   downloads, so following the link returns the same files. It must be part
 *   of the cache key too.
 */
export function buildLinkHref(
  path: string,
  query: Record<string, QueryValue> = {},
  { distroDownloads = false }: { distroDownloads?: boolean } = {}
): string {
  const url = new URL(path, API_BASE_URL)
  for (const [name, value] of Object.entries(query)) {
    if (value == null || isCallerParam(name)) continue
    if (Array.isArray(value) && value.length === 0) continue
    url.searchParams.set(name, value.toString())
  }
  if (distroDownloads) url.searchParams.set('apiKey', SPECIAL_API_KEY)
  return url.toString()
}
