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

  it.each([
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
