import { handleMcp } from '../../../lib/agents/mcp'
import {
  EXPOSED_HEADERS,
  checkRateLimit,
  rejection,
  withHeaders
} from '../../../lib/agents/rateLimit'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'content-type, accept, x-api-key, mcp-session-id, mcp-protocol-version',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': EXPOSED_HEADERS
}

async function handler(request: Request): Promise<Response> {
  const limit = checkRateLimit(request)
  if (!limit.ok) return withHeaders(rejection(limit), CORS_HEADERS)
  const response = await handleMcp(request)
  return withHeaders(new Response(response.body, response), {
    ...limit.headers,
    ...CORS_HEADERS
  })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

export { handler as DELETE, handler as GET, handler as POST }
