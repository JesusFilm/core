import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { retireMcpAccount } from './schema/userDelete/service/retireMcpAccount'
import { type UsersHostDependencies, createUsersHost } from './server'

function fixture() {
  const authorization = {
    handler: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    maintain: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(true),
    ready: vi.fn().mockResolvedValue(undefined),
    retireAccount: vi.fn().mockResolvedValue({ status: 'complete' })
  }
  const stopWorkers = vi.fn().mockResolvedValue(undefined)
  const dependencies: UsersHostDependencies = {
    graphql: vi.fn(),
    checkReady: vi.fn().mockResolvedValue(undefined),
    startWorkers: vi.fn().mockResolvedValue(stopWorkers),
    disconnect: vi.fn().mockResolvedValue(undefined),
    onError: vi.fn(),
    embedded: {
      authorization,
      publicHost: 'issuer.example',
      privateHost: 'users.internal'
    }
  }
  return { dependencies, authorization, stopWorkers }
}

function request(
  host: Awaited<ReturnType<typeof createUsersHost>>,
  url: string,
  hostname = 'issuer.example',
  method = 'GET',
  headers: Record<string, string | undefined> = {}
) {
  const res = Object.assign(new EventEmitter(), {
    writeHead: vi.fn(),
    end: vi.fn(),
    destroy: vi.fn(),
    headersSent: false
  })
  host.server.emit(
    'request',
    { url, method, headers: { host: hostname, ...headers } } as IncomingMessage,
    res as unknown as ServerResponse
  )
  return res
}

describe('composed Users host', () => {
  let host: Awaited<ReturnType<typeof createUsersHost>> | undefined

  afterEach(async () => {
    await host?.close()
    vi.unstubAllEnvs()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    ['/.well-known/openid-configuration', 'GET'],
    ['/.well-known/oauth-authorization-server', 'GET'],
    ['/jwks', 'GET'],
    ['/auth?client_id=client', 'GET'],
    ['/auth/interaction_id', 'POST'],
    ['/reg', 'POST'],
    ['/token', 'POST'],
    ['/interaction/interaction_id', 'GET'],
    ['/interaction/interaction_id/details', 'POST'],
    ['/interaction/interaction_id/decision', 'OPTIONS'],
    ['/connections', 'POST'],
    ['/connections/completion', 'POST'],
    ['/connection-completion', 'POST'],
    ['/connections/abc/disconnect', 'POST']
  ])('mounts public %s %s on the existing authority', async (url, method) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    const response = request(host, url, 'issuer.example', method)
    expect(authorization.handler).toHaveBeenCalledOnce()
    expect(dependencies.graphql).not.toHaveBeenCalled()
    response.emit('close')
  })

  it.each([
    '/graphql',
    '/internal/permissions/retire-account',
    '/internal/reads/exchange',
    '/internal/operations',
    '/token/introspection',
    '/health',
    '/.well-known/apollo/server-health',
    '/unrecognized',
    '/auth/uid/extra',
    '/connections/abc/unknown'
  ])('rejects public %s even with service credentials', async (url) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    const response = request(host, url, 'issuer.example', 'POST', {
      authorization: 'Bearer valid-private-secret'
    })
    expect(response.writeHead).toHaveBeenCalledWith(404, expect.any(Object))
    expect(authorization.handler).not.toHaveBeenCalled()
    expect(dependencies.graphql).not.toHaveBeenCalled()
  })

  it.each(['/reg', '/token', '/connections', '/interaction/id/details'])(
    'rejects the wrong public method for %s',
    async (url) => {
      const { dependencies, authorization } = fixture()
      host = await createUsersHost(dependencies)
      expect(request(host, url).writeHead).toHaveBeenCalledWith(
        405,
        expect.any(Object)
      )
      expect(authorization.handler).not.toHaveBeenCalled()
    }
  )

  it.each([
    '/internal/reads/exchange',
    '/internal/reads/media-jobs/prepare',
    '/internal/permissions/begin',
    '/internal/permissions/retire-account',
    '/internal/operations',
    '/token/introspection'
  ])('delegates private %s with original credentials', async (url) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    const response = request(host, url, 'users.internal', 'POST', {
      authorization: 'Bearer service'
    })
    expect(authorization.handler).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer service',
          host: 'users.internal'
        })
      }),
      response
    )
    response.emit('close')
  })

  it.each(['/internal/unknown', '/internal/reads/unknown', '/auth', '/token'])(
    'does not expose private unknown or public protocol path %s',
    async (url) => {
      const { dependencies, authorization } = fixture()
      host = await createUsersHost(dependencies)
      expect(
        request(host, url, 'users.internal', 'POST').writeHead
      ).toHaveBeenCalledWith(404, expect.any(Object))
      expect(authorization.handler).not.toHaveBeenCalled()
    }
  )

  it.each([
    '/internal/../token',
    '//token',
    '//[',
    '//',
    '/%74oken',
    '/token%2f',
    '/token\\x',
    'http://issuer.example/token',
    '/token#x',
    '/./token'
  ])('rejects ambiguous path %s', async (url) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    expect(
      request(host, url, 'issuer.example', 'POST').writeHead
    ).toHaveBeenCalledWith(400, expect.any(Object))
    expect(authorization.handler).not.toHaveBeenCalled()
  })

  it.each([
    { 'x-forwarded-host': 'issuer.example' },
    { forwarded: 'host=issuer.example' }
  ])('does not trust forwarded host evidence %j', async (headers) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    expect(
      request(host, '/token', 'attacker.example', 'POST', headers).writeHead
    ).toHaveBeenCalledWith(400, expect.any(Object))
    expect(authorization.handler).not.toHaveBeenCalled()
  })

  it('preserves Yoga handling and readiness while authority work fails', async () => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    authorization.ready.mockRejectedValue(new Error('database unavailable'))
    request(host, '/graphql', 'users.internal', 'POST', {
      'x-hive-signature': 'existing-hmac'
    })
    const response = request(
      host,
      '/.well-known/apollo/server-health',
      'users.internal'
    )
    await vi.waitFor(() =>
      expect(response.writeHead).toHaveBeenCalledWith(503, expect.any(Object))
    )
    expect(dependencies.graphql).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-hive-signature': 'existing-hmac'
        })
      }),
      expect.any(Object)
    )
    expect(dependencies.checkReady).toHaveBeenCalledOnce()
  })

  it('starts without authorization or authority secrets when disabled', async () => {
    const { dependencies } = fixture()
    dependencies.embedded = undefined
    host = await createUsersHost(dependencies)
    request(host, '/graphql', 'gateway', 'POST')
    expect(
      request(host, '/.well-known/openid-configuration', 'gateway').writeHead
    ).toHaveBeenCalledWith(404, expect.any(Object))
    await vi.waitFor(() => expect(dependencies.graphql).toHaveBeenCalledOnce())
  })

  it('owns one maintenance timer, retirement binding, drain and worker cleanup', async () => {
    vi.useFakeTimers()
    vi.stubEnv('USERS_AUTHORIZATION_ENABLED', 'true')
    const { dependencies, authorization, stopWorkers } = fixture()
    host = await createUsersHost(dependencies)
    await retireMcpAccount('original-firebase-uid')
    expect(authorization.retireAccount).toHaveBeenCalledWith(
      'original-firebase-uid'
    )
    await vi.advanceTimersByTimeAsync(60000)
    expect(authorization.maintain).toHaveBeenCalledOnce()
    const first = host.close()
    expect(host.close()).toBe(first)
    await expect(first).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(authorization.maintain).toHaveBeenCalledOnce()
    expect(stopWorkers).toHaveBeenCalledOnce()
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
    expect(
      request(host, '/graphql', 'users.internal').writeHead
    ).toHaveBeenCalledWith(503, expect.any(Object))
    await expect(retireMcpAccount('original-firebase-uid')).rejects.toThrow(
      'unavailable'
    )
  })

  it('keeps storage available when accepted work exceeds the transport drain', async () => {
    const { dependencies, authorization, stopWorkers } = fixture()
    let settle!: () => void
    const pending = new Promise<void>((resolve) => {
      settle = resolve
    })
    authorization.stop.mockImplementation((signal?: AbortSignal) =>
      signal ? Promise.resolve(false) : pending.then(() => true)
    )
    host = await createUsersHost(dependencies)
    await expect(host.close()).resolves.toBe(false)
    expect(stopWorkers).toHaveBeenCalledOnce()
    expect(dependencies.disconnect).not.toHaveBeenCalled()
    settle()
    await host.settle()
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
  })

  it('cleans failed startup without starting workers or listening', async () => {
    const { dependencies, authorization } = fixture()
    authorization.start.mockRejectedValue(new Error('unsafe role'))
    await expect(createUsersHost(dependencies)).rejects.toThrow('unsafe role')
    expect(dependencies.startWorkers).not.toHaveBeenCalled()
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
  })

  it('retains drain and storage cleanup when worker shutdown fails', async () => {
    const { dependencies, stopWorkers } = fixture()
    stopWorkers.mockRejectedValue(new Error('Redis unavailable'))
    host = await createUsersHost(dependencies)
    await expect(host.close()).rejects.toThrow('Users shutdown failed')
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
    expect(dependencies.onError).toHaveBeenCalledOnce()
    host = undefined
  })
})
