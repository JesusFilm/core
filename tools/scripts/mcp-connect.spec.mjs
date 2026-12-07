import { createCompletionHandler } from './mcp-connect.mjs'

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
