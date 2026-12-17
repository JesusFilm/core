import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

function endpoint(value) {
  const url = new URL(value)
  if (
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid configured endpoint')
  return url
}
async function json(url, body, authorization) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(35000),
    headers: {
      'Content-Type':
        body instanceof URLSearchParams
          ? 'application/x-www-form-urlencoded'
          : 'application/json',
      ...(authorization ? { Authorization: authorization } : {})
    },
    body:
      body instanceof URLSearchParams ? body.toString() : JSON.stringify(body)
  })
  if (!response.ok) throw new Error('Connection request failed')
  return response.json()
}

/** Called only by the registered loopback callback. A client-owned callback can
 * omit this helper and retain its own completion page and manual Admin return.
 */
export function createCompletionHandler(
  {
    issuer,
    resource,
    admin,
    clientId,
    redirectUri,
    verifier,
    state,
    expiresAt
  },
  request = json
) {
  const authority = endpoint(issuer)
  const destination = new URL('/agents', endpoint(admin)).href
  const audience = endpoint(resource).href
  let used = false
  return async (callbackUrl) => {
    const url = new URL(callbackUrl, redirectUri)
    if (
      url.origin !== new URL(redirectUri).origin ||
      url.pathname !== new URL(redirectUri).pathname ||
      used
    )
      return { status: 400, message: 'Invalid or already used callback.' }
    const supplied = url.searchParams.getAll('state')
    if (
      supplied.length !== 1 ||
      Buffer.byteLength(supplied[0]) !== Buffer.byteLength(state) ||
      !timingSafeEqual(Buffer.from(supplied[0]), Buffer.from(state))
    )
      return { status: 400, message: 'Invalid callback state.' }
    used = true
    if (Date.now() > expiresAt)
      return { status: 410, message: 'Setup expired. Start a new connection.' }
    if (url.searchParams.get('error') === 'access_denied')
      return { status: 403, message: 'Connection was not approved.' }
    if (url.searchParams.has('error'))
      return {
        status: 502,
        message: 'Authorization failed. Start a new connection.'
      }
    const codes = url.searchParams.getAll('code')
    if (codes.length !== 1 || !codes[0])
      return { status: 400, message: 'Authorization code is missing.' }
    try {
      const token = await request(
        new URL('/token', authority).href,
        new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          redirect_uri: redirectUri,
          code: codes[0],
          code_verifier: verifier,
          resource: audience
        })
      )
      if (
        typeof token.access_token !== 'string' ||
        token.token_type?.toLowerCase() !== 'bearer'
      )
        throw new Error('Exchange failed')
      // The authority checks the exchanged token and performs journeys_list
      // through MCP, including its ordinary output authorization, before storing
      // the account-bound one-time completion receipt.
      const completion = await request(
        new URL('/connection-completion', authority).href,
        {},
        `Bearer ${token.access_token}`
      )
      if (completion.destination !== destination)
        throw new Error('Unexpected Admin destination')
      return { status: 303, location: destination }
    } catch {
      return {
        status: 502,
        message:
          'Connection exchange or read verification failed. Return to Connected agents to review the connection.'
      }
    }
  }
}

export async function connect(env = process.env) {
  const issuer = endpoint(env.MCP_ISSUER_URL)
  const resource = endpoint(env.MCP_PUBLIC_URL)
  const admin = endpoint(env.JOURNEYS_ADMIN_URL)
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  let complete
  let handler
  const finished = new Promise((resolve) => {
    complete = resolve
  })
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    if (req.method !== 'GET' || !handler) {
      res.writeHead(404).end('Not found')
      return
    }
    const outcome = await handler(req.url)
    res
      .writeHead(
        outcome.status,
        outcome.location ? { Location: outcome.location } : {}
      )
      .end(outcome.message ?? '')
    if (outcome.status !== 400) complete(outcome.status)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const timer = setTimeout(() => complete(410), 600000)
  try {
    const address = server.address()
    const redirectUri = `http://127.0.0.1:${address.port}/callback`
    const client = await json(new URL('/reg', issuer).href, {
      client_name: 'NextSteps local MCP verification',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: 'journeys:read journeys:edit'
    })
    if (typeof client.client_id !== 'string')
      throw new Error('Registration failed')
    handler = createCompletionHandler({
      issuer: issuer.href,
      resource: resource.href,
      admin: admin.href,
      clientId: client.client_id,
      redirectUri,
      verifier,
      state,
      expiresAt: Date.now() + 600000
    })
    const authorization = new URL('/auth', issuer)
    authorization.search = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri,
      scope: 'journeys:read journeys:edit',
      resource: resource.href,
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url')
    }).toString()
    process.stdout.write(
      `Open this authorization link in your browser. Do not copy it into evidence or logs.\n${authorization.href}\n`
    )
    return await finished
  } finally {
    clearTimeout(timer)
    await new Promise((resolve) => server.close(resolve))
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  connect()
    .then((status) => {
      if (status !== 303) process.exitCode = 1
    })
    .catch(() => {
      process.stderr.write(
        'Local connection check failed. Review the configured local endpoints.\n'
      )
      process.exitCode = 1
    })
}
