import { handleMcp } from '../../../lib/agents/mcp'
import { EXPOSED_HEADERS, checkRateLimit } from '../../../lib/agents/rateLimit'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'content-type, accept, x-api-key, mcp-session-id, mcp-protocol-version',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': EXPOSED_HEADERS
}

export async function POST(request: Request): Promise<Response> {
  const rateLimit = checkRateLimit(request)
  const response = rateLimit.ok
    ? await handleMcp(request)
    : Response.json(rateLimit.body, { status: rateLimit.status })
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries({
    ...rateLimit.headers,
    ...CORS_HEADERS
  })) {
    headers.set(name, value)
  }
  return new Response(response.body, { status: response.status, headers })
}

function methodNotAllowed(): Response {
  return new Response(null, {
    status: 405,
    headers: { ...CORS_HEADERS, Allow: 'POST' }
  })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

export { methodNotAllowed as DELETE, methodNotAllowed as GET }
