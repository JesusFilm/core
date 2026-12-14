import { createServer } from 'node:http'

import { connect, createCompletionHandler } from './mcp-connect.mjs'

vi.mock('node:http', () => ({ createServer: vi.fn() }))

it('offers both access choices through the local setup entry with a controlled callback', async () => {
  let callback
  vi.mocked(createServer).mockImplementation((handle) => {
    callback = handle
    return {
      once: vi.fn(),
      listen: (_port, _host, ready) => ready(),
      address: () => ({ port: 12345 }),
      close: (done) => done()
    }
  })
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ client_id: 'registered-client' }))
    .mockResolvedValueOnce(
      Response.json({ access_token: 'controlled-token', token_type: 'Bearer' })
    )
    .mockResolvedValueOnce(
      Response.json({ destination: 'http://localhost:3000/agents' })
    )
  vi.stubGlobal('fetch', fetch)
  let authorization
  const write = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((message) => {
      authorization = new URL(String(message).split('\n')[1])
      const response = { setHeader: vi.fn(), writeHead: vi.fn(), end: vi.fn() }
      response.writeHead.mockReturnValue(response)
      void callback(
        {
          method: 'GET',
          url: `/callback?code=controlled-code&state=${authorization.searchParams.get('state')}`
        },
        response
      )
      return true
    })
  try {
    await expect(
      connect({
        MCP_ISSUER_URL: 'http://127.0.0.1:4002',
        MCP_PUBLIC_URL: 'http://127.0.0.1:4003/mcp',
        JOURNEYS_ADMIN_URL: 'http://localhost:3000'
      })
    ).resolves.toBe(303)
    expect(JSON.parse(fetch.mock.calls[0][1].body).scope).toBe(
      'journeys:read journeys:edit'
    )
    expect(authorization.searchParams.get('scope')).toBe(
      'journeys:read journeys:edit'
    )
    expect(authorization.searchParams.get('resource')).toBe(
      'http://127.0.0.1:4003/mcp'
    )
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
  } finally {
    write.mockRestore()
    vi.unstubAllGlobals()
  }
})

const config = {
  issuer: 'http://127.0.0.1:4002',
  resource: 'http://127.0.0.1:4003/mcp',
  admin: 'http://localhost:3000',
  clientId: 'registered-client',
  redirectUri: 'http://127.0.0.1:12345/callback',
  verifier: 'saved-pkce-verifier',
  state: 'saved-state',
  expiresAt: Date.now() + 600000
}
function fixture(overrides = {}) {
  const request = vi
    .fn()
    .mockResolvedValueOnce({
      access_token: 'exchanged-credential',
      token_type: 'Bearer'
    })
    .mockResolvedValueOnce({ destination: 'http://localhost:3000/agents' })
  return {
    request,
    handle: createCompletionHandler({ ...config, ...overrides }, request)
  }
}
it('exchanges at the registered callback using PKCE before verified completion and a clean Admin return', async () => {
  const { request, handle } = fixture()
  expect(await handle('/callback?code=oauth-code&state=saved-state')).toEqual({
    status: 303,
    location: 'http://localhost:3000/agents'
  })
  expect(request.mock.calls[0][1].get('redirect_uri')).toBe(config.redirectUri)
  expect(request.mock.calls[0][1].get('code_verifier')).toBe(config.verifier)
  expect(request.mock.calls[0][1].get('code')).toBe('oauth-code')
  expect(request.mock.calls[1]).toEqual([
    'http://127.0.0.1:4002/connection-completion',
    {},
    'Bearer exchanged-credential'
  ])
  expect(
    (await handle('/callback?code=oauth-code&state=saved-state')).status
  ).toBe(400)
})
it.each([
  '/callback?code=code&state=wrong',
  '/callback?code=code&state=saved-state&state=duplicate',
  '/elsewhere?code=code&state=saved-state',
  '/callback?error=access_denied&state=saved-state',
  '/callback?state=saved-state'
])('does not exchange or redirect as success for %s', async (url) => {
  const { handle, request } = fixture()
  expect(await handle(url)).not.toHaveProperty('location')
  expect(request).not.toHaveBeenCalled()
})
it('distinguishes expired setup from denied setup', async () => {
  const { handle, request } = fixture({ expiresAt: Date.now() - 1 })
  expect((await handle('/callback?code=code&state=saved-state')).status).toBe(
    410
  )
  expect(request).not.toHaveBeenCalled()
})
it.each(['exchange', 'read', 'destination'])(
  'does not redirect as success after failed %s',
  async (failure) => {
    const { handle, request } = fixture()
    request.mockReset()
    if (failure === 'exchange')
      request.mockRejectedValue(new Error('failed exchange'))
    else {
      request.mockResolvedValueOnce({
        access_token: 'credential',
        token_type: 'Bearer'
      })
      if (failure === 'read')
        request.mockRejectedValueOnce(new Error('failed read'))
      else
        request.mockResolvedValueOnce({
          destination: 'https://untrusted.example/agents?code=secret'
        })
    }
    expect(await handle('/callback?code=code&state=saved-state')).toMatchObject(
      { status: 502 }
    )
  }
)

it('distinguishes authorization failures from explicit denial', async () => {
  const { handle, request } = fixture()
  expect(
    (await handle('/callback?error=server_error&state=saved-state')).status
  ).toBe(502)
  expect(request).not.toHaveBeenCalled()
})
