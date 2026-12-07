import { handleMcp } from '../../../lib/agents/mcp'
import { EXPOSED_HEADERS, checkRateLimit } from '../../../lib/agents/rateLimit'

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
const PUBLIC_DOMAINS = ['arclight.org', 'arc.gt']

function fromEnv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '')
}

function hostnameOf(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname
  } catch {
    return null
  }
}

function isAllowedHost(host: string): boolean {
  const hostname = hostnameOf(host)
  if (hostname == null) return false
  return (
    LOCAL_HOSTS.includes(hostname) ||
    PUBLIC_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
    ) ||
    fromEnv(process.env.AGENTS_MCP_ALLOWED_HOSTS).includes(hostname)
  )
}

function isAllowedOrigin(host: string, origin: string): boolean {
  const isLocal = LOCAL_HOSTS.includes(hostnameOf(host) ?? '')
  const schemes = isLocal ? ['https', 'http'] : ['https']
  return (
    schemes.some(
      (scheme) => origin === new URL(`${scheme}://${host}`).origin
    ) || fromEnv(process.env.AGENTS_MCP_ALLOWED_ORIGINS).includes(origin)
  )
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin == null ? {} : { 'Access-Control-Allow-Origin': origin }),
    'Access-Control-Allow-Headers':
      'content-type, accept, x-api-key, mcp-protocol-version, mcp-method, mcp-name',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': EXPOSED_HEADERS,
    Vary: 'Origin'
  }
}

function forbidden(error: string, message: string): Response {
  return Response.json(
    { error, message },
    { status: 403, headers: { Vary: 'Origin' } }
  )
}

function guarded(
  respond: (request: Request) => Response | Promise<Response>
): (request: Request) => Promise<Response> {
  return async (request) => {
    const host = request.headers.get('host')
    if (host == null || !isAllowedHost(host)) {
      return forbidden('forbidden_host', 'Host is not allowed')
    }
    const origin = request.headers.get('origin')
    if (origin != null && !isAllowedOrigin(host, origin)) {
      return forbidden('forbidden_origin', 'Origin is not allowed')
    }
    const response = await respond(request)
    const headers = new Headers(response.headers)
    for (const [name, value] of Object.entries(corsHeaders(origin))) {
      headers.set(name, value)
    }
    return new Response(response.body, { status: response.status, headers })
  }
}

export const POST = guarded(async (request) => {
  // Every POST is metered on purpose, handshake (initialize, tools/list) and
  // ping included, and before the body is read. Charging only tools/call
  // would mean parsing the body apart from the SDK, which a tool call behind
  // byte order marks slipped past, and would leave every other message free.
  const rateLimit = await checkRateLimit(request)
  const response = rateLimit.ok
    ? await handleMcp(request)
    : Response.json(rateLimit.body, { status: rateLimit.status })
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(rateLimit.headers)) {
    headers.set(name, value)
  }
  return new Response(response.body, { status: response.status, headers })
})

export const OPTIONS = guarded(() => new Response(null, { status: 204 }))

const methodNotAllowed = guarded(
  () => new Response(null, { status: 405, headers: { Allow: 'POST' } })
)

export { methodNotAllowed as DELETE, methodNotAllowed as GET }
