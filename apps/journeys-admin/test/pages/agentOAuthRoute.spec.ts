import type { NextApiRequest, NextApiResponse } from 'next'

import handler from '../../pages/api/agent-oauth/[...path]'

const issuer = 'https://auth-nextsteps.stage.central.jesusfilm.org'
const admin = 'https://admin-stage.nextstep.is'
const prefix = '/api/agent-oauth'

function request(
  path: string,
  overrides: Partial<NextApiRequest> = {}
): NextApiRequest {
  return {
    method: 'GET',
    url: `${prefix}${path}`,
    headers: {},
    ...overrides
  } as NextApiRequest
}

function response() {
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    end: vi.fn(),
    json: vi.fn(),
    send: vi.fn()
  }
  return { res: res as unknown as NextApiResponse, ...res }
}

const consentHeaders = {
  host: 'admin-stage.nextstep.is',
  origin: admin,
  'sec-fetch-site': 'same-origin',
  authorization: 'Bearer firebase-id-token',
  'content-type': 'application/json'
}

describe('agent OAuth browser routes', () => {
  const upstream = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubEnv('MCP_ISSUER_URL', issuer)
    vi.stubEnv('AUTH_ISSUER', issuer)
    vi.stubGlobal('fetch', upstream)
    upstream.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('starts authorization with scoped, host-only signed cookies on Admin', async () => {
    const headers = new Headers({ Location: '/interaction/abc' })
    const attributes = 'HttpOnly; Secure; SameSite=Lax'
    headers.append(
      'Set-Cookie',
      `_interaction=abc; Path=/interaction/abc; ${attributes}`
    )
    headers.append(
      'Set-Cookie',
      `_interaction.sig=sig; path=/interaction/abc; ${attributes}`
    )
    headers.append(
      'Set-Cookie',
      `_interaction_resume=abc; Path=/auth/abc; ${attributes}`
    )
    headers.append(
      'Set-Cookie',
      `_interaction_resume.sig=sig; Path=/auth/abc; ${attributes}`
    )
    headers.append('Set-Cookie', 'other=value; Path=/')
    headers.append(
      'Set-Cookie',
      '_session=unexpected; Path=/; Domain=central.jesusfilm.org'
    )
    upstream.mockResolvedValue(new Response(null, { status: 303, headers }))
    const result = response()

    await handler(
      request('/auth?scope=journeys%3Aread+journeys%3Aedit&state=original'),
      result.res
    )

    expect(upstream).toHaveBeenCalledWith(
      new URL(
        '/auth?scope=journeys%3Aread+journeys%3Aedit&state=original',
        issuer
      ),
      expect.objectContaining({ method: 'GET', redirect: 'manual' })
    )
    expect(result.setHeader).toHaveBeenCalledWith(
      'Location',
      `${prefix}/interaction/abc`
    )
    expect(result.setHeader).toHaveBeenCalledWith('Set-Cookie', [
      `_interaction=abc; Path=${prefix}/interaction/abc; ${attributes}`,
      `_interaction.sig=sig; Path=${prefix}/interaction/abc; ${attributes}`,
      `_interaction_resume=abc; Path=${prefix}/auth/abc; ${attributes}`,
      `_interaction_resume.sig=sig; Path=${prefix}/auth/abc; ${attributes}`
    ])
    expect(result.status).toHaveBeenCalledWith(303)
  })

  it.each(['details', 'review', 'decision'])(
    'forwards the exact origin, identity and interaction proof for %s',
    async (step) => {
      upstream.mockResolvedValue(
        Response.json(
          { error: 'request_denied', recovery: 'sign_in_required' },
          { status: 401 }
        )
      )
      const result = response()
      const body = { csrf: 'review-csrf', reviewToken: 'review-proof' }
      await handler(
        request(`/interaction/abc/${step}`, {
          method: 'POST',
          body,
          headers: {
            ...consentHeaders,
            cookie:
              'AdminSession=private; _interaction=abc; _interaction.sig=sig; NEXT_LOCALE=en',
            'x-forwarded-host': 'untrusted.example'
          }
        }),
        result.res
      )
      const [target, init] = upstream.mock.calls[0]
      expect(target).toEqual(new URL(`/interaction/abc/${step}`, issuer))
      expect(init).toMatchObject({
        method: 'POST',
        redirect: 'manual',
        body: JSON.stringify(body)
      })
      expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
        authorization: 'Bearer firebase-id-token',
        'content-type': 'application/json',
        cookie: '_interaction=abc; _interaction.sig=sig',
        origin: admin
      })
      expect(result.status).toHaveBeenCalledWith(401)
    }
  )

  it('passes through only the provider-validated callback after resume', async () => {
    const callback = 'http://127.0.0.1:49152/callback?code=code&state=original'
    upstream.mockResolvedValue(
      new Response(null, { status: 303, headers: { Location: callback } })
    )
    const result = response()
    await handler(
      request('/auth/abc', {
        headers: {
          cookie: '_interaction_resume=abc; _interaction_resume.sig=sig'
        }
      }),
      result.res
    )
    expect(result.setHeader).toHaveBeenCalledWith('Location', callback)
    expect(result.status).toHaveBeenCalledWith(303)
    expect(new Headers(upstream.mock.calls[0][1]?.headers).get('Cookie')).toBe(
      '_interaction_resume=abc; _interaction_resume.sig=sig'
    )
  })

  it.each([
    [{ ...consentHeaders, origin: undefined }, 403],
    [{ ...consentHeaders, origin: 'https://other.example' }, 403],
    [{ ...consentHeaders, 'sec-fetch-site': 'cross-site' }, 403],
    [{ ...consentHeaders, authorization: undefined }, 401]
  ] as const)(
    'blocks origin and identity failures before forwarding',
    async (headers, status) => {
      const result = response()
      await handler(
        request('/interaction/abc/decision', {
          method: 'POST',
          headers,
          body: {}
        }),
        result.res
      )
      expect(result.status).toHaveBeenCalledWith(status)
      expect(upstream).not.toHaveBeenCalled()
    }
  )

  it('establishes a host-only strict management session on the Admin path', async () => {
    const headers = new Headers()
    const attributes = 'HttpOnly; Secure; SameSite=Strict; Max-Age=600'
    headers.append(
      'Set-Cookie',
      `agent_management=proof; Path=/connections; ${attributes}`
    )
    headers.append('Set-Cookie', 'agent_management=wrong; Path=/')
    headers.append(
      'Set-Cookie',
      'agent_management=wrong; Path=/connections; Domain=jesusfilm.org'
    )
    headers.append('Set-Cookie', '_session=oauth; Path=/')
    headers.append('Set-Cookie', 'AdminSession=private; Path=/')
    upstream.mockResolvedValue(
      Response.json({ csrf: 'csrf', connections: [] }, { headers })
    )
    const result = response()
    await handler(
      request('/connections', {
        method: 'POST',
        body: {},
        headers: consentHeaders
      }),
      result.res
    )
    expect(upstream).toHaveBeenCalledWith(
      new URL('/connections', issuer),
      expect.objectContaining({
        method: 'POST',
        body: '{}',
        redirect: 'manual'
      })
    )
    expect(result.setHeader).toHaveBeenCalledWith('Set-Cookie', [
      `agent_management=proof; Path=${prefix}/connections; ${attributes}`
    ])
    expect(result.status).toHaveBeenCalledWith(200)
  })

  it.each([
    '/connections',
    '/connections/active-edit',
    '/connections/completion',
    '/connections/banner-start',
    '/connections/banner-completion',
    ...[
      'name',
      'members',
      'access-options',
      'access-review',
      'access-approve',
      'review',
      'approve',
      'disconnect'
    ].map((action) => `/connections/connection-a/${action}`)
  ])(
    'forwards only management proof and preserves issuer denials for %s',
    async (path) => {
      upstream.mockResolvedValue(
        Response.json({ error: 'review_again' }, { status: 409 })
      )
      const result = response()
      const body = { csrf: 'csrf', clientId: 'client-a', expectedVersion: 7 }
      await handler(
        request(path, {
          method: 'POST',
          body,
          headers: {
            ...consentHeaders,
            cookie:
              'AdminSession=private; agent_management=proof; _session=oauth; _interaction=other; NEXT_LOCALE=en',
            'x-forwarded-host': 'untrusted.example'
          }
        }),
        result.res
      )
      expect(upstream.mock.calls[0][0]).toEqual(new URL(path, issuer))
      const init = upstream.mock.calls[0][1]
      expect(init).toMatchObject({
        method: 'POST',
        body: JSON.stringify(body),
        redirect: 'manual'
      })
      expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
        authorization: 'Bearer firebase-id-token',
        'content-type': 'application/json',
        origin: admin,
        cookie: 'agent_management=proof'
      })
      expect(result.status).toHaveBeenCalledWith(409)
      expect(result.send).toHaveBeenCalledWith(
        Buffer.from('{"error":"review_again"}')
      )
    }
  )

  it.each([
    [{ ...consentHeaders, origin: undefined }, 403],
    [{ ...consentHeaders, origin: 'https://other.example' }, 403],
    [{ ...consentHeaders, origin: admin + '/' }, 403],
    [{ ...consentHeaders, 'sec-fetch-site': 'cross-site' }, 403],
    [{ ...consentHeaders, 'sec-fetch-site': 'same-site' }, 403],
    [{ ...consentHeaders, authorization: undefined }, 401],
    [{ ...consentHeaders, authorization: 'Bearer token extra' }, 401],
    [{ ...consentHeaders, 'content-type': 'text/plain' }, 400]
  ] as const)(
    'rejects invalid management origins, identity and content types',
    async (headers, status) => {
      const result = response()
      await handler(
        request('/connections/connection-a/disconnect', {
          method: 'POST',
          headers,
          body: {}
        }),
        result.res
      )
      expect(result.status).toHaveBeenCalledWith(status)
      expect(upstream).not.toHaveBeenCalled()
    }
  )

  it.each([undefined, null, [], 'body'])(
    'rejects invalid management JSON bodies',
    async (body) => {
      const result = response()
      await handler(
        request('/connections', {
          method: 'POST',
          headers: consentHeaders,
          body
        }),
        result.res
      )
      expect(result.status).toHaveBeenCalledWith(400)
      expect(upstream).not.toHaveBeenCalled()
    }
  )

  it.each([
    '/connections',
    '/connections/active-edit',
    '/connections/connection-a/name'
  ])('requires POST for %s', async (path) => {
    const result = response()
    await handler(request(path), result.res)
    expect(result.status).toHaveBeenCalledWith(405)
    expect(result.setHeader).toHaveBeenCalledWith('Allow', 'POST')
    expect(upstream).not.toHaveBeenCalled()
  })

  it('fails closed when the configured issuer does not match', async () => {
    vi.stubEnv('AUTH_ISSUER', 'https://other.example')
    const result = response()
    await handler(
      request('/connections', {
        method: 'POST',
        headers: consentHeaders,
        body: {}
      }),
      result.res
    )
    expect(result.status).toHaveBeenCalledWith(404)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('returns a safe retry response when management forwarding fails', async () => {
    upstream.mockRejectedValue(new Error('private upstream details'))
    const result = response()
    await handler(
      request('/connections', {
        method: 'POST',
        headers: consentHeaders,
        body: {}
      }),
      result.res
    )
    expect(result.status).toHaveBeenCalledWith(502)
    expect(result.json).toHaveBeenCalledWith({
      error: 'request_denied',
      recovery: 'retry'
    })
  })

  it.each([
    '/connections/connection-a/unknown',
    '/connections/../token',
    '/connections/%61bc/name',
    '/connections?issuer=https://other.example',
    '/connections/connection-a/name/extra',
    '/token',
    '/reg',
    '/internal/operations',
    '//any.example/auth',
    '/auth/../token',
    '/interaction/%61bc/details'
  ])('does not proxy %s', async (path) => {
    const result = response()
    await handler(request(path), result.res)
    expect(result.status).toHaveBeenCalledWith(404)
    expect(upstream).not.toHaveBeenCalled()
  })
})
