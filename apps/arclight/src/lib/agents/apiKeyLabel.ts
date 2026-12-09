import { logger } from '../../logger'

const GATEWAY_URL =
  process.env.AGENTS_GATEWAY_URL ?? 'https://api-gateway.central.jesusfilm.org/'

const CACHE_TTL_MS = 5 * 60 * 1000
const CACHE_MAX_ENTRIES = 1000
const LOOKUP_TIMEOUT_MS = 1000

export const ANONYMOUS_LABEL = 'anonymous'
const UNDESCRIBED_LABEL = 'keyed'

const QUERY = `
  query AgentsApiKey($key: String!) {
    arclightApiKeyByKey(key: $key) { desc }
  }
`

interface LookupResponse {
  data?: { arclightApiKeyByKey: { desc: string | null } | null }
  errors?: unknown[]
}

const cache = new Map<string, { label: string; expiresAt: number }>()

function remember(apiKey: string, label: string): void {
  cache.delete(apiKey)
  const oldest = cache.keys().next().value
  if (cache.size >= CACHE_MAX_ENTRIES && oldest != null) cache.delete(oldest)
  cache.set(apiKey, { label, expiresAt: Date.now() + CACHE_TTL_MS })
}

export function getCachedApiKeyLabel(apiKey: string): string | undefined {
  const cached = cache.get(apiKey)
  if (cached == null || cached.expiresAt <= Date.now()) return undefined
  return cached.label
}

export async function getApiKeyLabel(apiKey: string): Promise<string> {
  const cached = getCachedApiKeyLabel(apiKey)
  if (cached != null) return cached

  try {
    const response = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-graphql-client-name': 'arclight'
      },
      body: JSON.stringify({ query: QUERY, variables: { key: apiKey } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
    })
    const { data, errors } = (await response.json()) as LookupResponse
    if (!response.ok || data == null || errors != null) {
      throw new Error(`Gateway responded ${response.status} with no result`)
    }
    const record = data.arclightApiKeyByKey
    const label =
      record == null ? ANONYMOUS_LABEL : record.desc || UNDESCRIBED_LABEL
    remember(apiKey, label)
    return label
  } catch (error) {
    logger.warn(
      { error },
      'Agents API key lookup failed, treating as anonymous'
    )
    return ANONYMOUS_LABEL
  }
}
