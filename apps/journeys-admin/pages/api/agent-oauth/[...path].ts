import type { NextApiRequest, NextApiResponse } from 'next'

import { agentIssuer, agentOAuthPath } from '../../../src/libs/agentIssuer'

const navigationPath =
  /^\/(?:auth(?:\/[\w-]{1,128})?|interaction\/[\w-]{1,128})$/
const consentPath = /^\/interaction\/[\w-]{1,128}\/(?:details|review|decision)$/
const managementPath =
  /^\/connections(?:\/(?:active-edit|completion|banner-start|banner-completion)|\/[A-Za-z0-9-]{1,128}\/(?:name|members|access-options|access-review|access-approve|review|approve|disconnect))?$/
const issuerCookie = /^_(?:session|interaction(?:_resume)?)(?:\.sig)?=/
const managementCookie = /^agent_management=/
const cookiePath = /;\s*path=(\/[^;]*)/i

export const config = {
  api: { bodyParser: { sizeLimit: '16kb' } }
}

/** Preserve provider signatures and constrain their cookies to the Admin OAuth routes. */
function browserCookie(
  cookie: string,
  management: boolean
): string | undefined {
  const allowedCookie = management ? managementCookie : issuerCookie
  if (!allowedCookie.test(cookie) || /;\s*domain=/i.test(cookie)) return
  const path = cookiePath.exec(cookie)?.[1]
  if (management) {
    if (path !== '/connections') return
    return cookie.replace(cookiePath, `; Path=${agentOAuthPath}/connections`)
  }
  if (path !== '/' && (!path || !navigationPath.test(path))) return
  return cookie.replace(
    cookiePath,
    `; Path=${agentOAuthPath}${path === '/' ? '/' : path}`
  )
}

function browserLocation(location: string, issuer: URL): string {
  const target = new URL(location, issuer)
  if (
    (target.protocol !== 'https:' &&
      !(
        target.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
      )) ||
    target.username ||
    target.password
  ) {
    throw new Error('Invalid OAuth redirect')
  }
  if (target.origin === issuer.origin && navigationPath.test(target.pathname))
    return `${agentOAuthPath}${target.pathname}${target.search}`
  return target.href
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  const issuer = agentIssuer(process.env)
  const prefix = `${agentOAuthPath}/`
  if (!issuer || !req.url?.startsWith(prefix)) {
    res.status(404).end()
    return
  }
  const target = req.url.slice(agentOAuthPath.length)
  const path = target.split('?')[0]
  const navigation = navigationPath.test(path)
  const consent = consentPath.test(path)
  const management = managementPath.test(target)
  const submission = consent || management
  if (!navigation && !submission) {
    res.status(404).end()
    return
  }
  const method = navigation ? 'GET' : 'POST'
  if (req.method !== method) {
    res.setHeader('Allow', method)
    res.status(405).end()
    return
  }

  const headers = new Headers()
  const allowedCookie = management ? managementCookie : issuerCookie
  const cookie = req.headers.cookie
    ?.split(';')
    .map((entry) => entry.trim())
    .filter((entry) => allowedCookie.test(entry))
    .join('; ')
  if (cookie) headers.set('Cookie', cookie)
  if (submission) {
    const origin = req.headers.origin
    const originUrl = origin ? URL.parse(origin) : null
    if (
      !origin ||
      !originUrl ||
      originUrl.origin !== origin ||
      originUrl.host !== req.headers.host ||
      (req.headers['sec-fetch-site'] != null &&
        req.headers['sec-fetch-site'] !== 'same-origin')
    ) {
      res.status(403).json({ error: 'invalid_origin' })
      return
    }
    const authorization = req.headers.authorization
    if (!authorization || !/^Bearer [^\s]+$/.test(authorization)) {
      res
        .status(401)
        .json({ error: 'request_denied', recovery: 'sign_in_required' })
      return
    }
    if (
      req.headers['content-type']?.split(';')[0] !== 'application/json' ||
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body)
    ) {
      res.status(400).json({ error: 'invalid_request' })
      return
    }
    headers.set('Origin', origin)
    headers.set('Authorization', authorization)
    headers.set('Content-Type', 'application/json')
  }

  try {
    const url = new URL(target, issuer)
    const response = await fetch(url, {
      method,
      headers,
      body: submission ? JSON.stringify(req.body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000)
    })
    const location = navigation ? response.headers.get('Location') : null
    const redirect = location ? browserLocation(location, url) : undefined
    const cookies = response.headers.getSetCookie().flatMap((cookie) => {
      const value = browserCookie(cookie, management)
      return value ? [value] : []
    })
    res.setHeader(
      'Content-Security-Policy',
      response.headers.get('Content-Security-Policy') ??
        "default-src 'none'; frame-ancestors 'none'"
    )
    if (cookies.length) res.setHeader('Set-Cookie', cookies)
    if (redirect) {
      res.setHeader('Location', redirect)
      res.status(response.status).end()
      return
    }
    const contentType = response.headers.get('Content-Type')
    if (contentType) res.setHeader('Content-Type', contentType)
    res.status(response.status).send(Buffer.from(await response.arrayBuffer()))
  } catch {
    res.status(502).json({ error: 'request_denied', recovery: 'retry' })
  }
}
