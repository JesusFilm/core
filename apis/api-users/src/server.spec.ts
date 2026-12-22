import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { type IncomingMessage, Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'

import { retireMcpAccount } from './schema/userDelete/service/retireMcpAccount'
import { type UsersHostDependencies, createUsersHost } from './server'

describe('Users authorization proxy fixture', () => {
  it('forwards credential verification only through the private POST allowlist', () => {
    const template = readFileSync(
      new URL('../authorization.nginx.conf.template', import.meta.url),
      'utf8'
    )
    const servers = template.match(/^server \{[\s\S]*?^\}/gm) ?? []
    const privateServer = servers.find((server) =>
      server.includes('listen 127.0.0.1:14880;')
    )
    const publicServers = servers.filter((server) =>
      server.includes('listen 127.0.0.1:14879')
    )
    const locations = (server: string) =>
      [...server.matchAll(/^ {2}location ~ (.+) \{\n([\s\S]*?)^ {2}\}/gm)].map(
        ([, pattern, body]) => ({
          path: new RegExp(pattern.replace(/^"|"$/g, '')),
          body
        })
      )
    const path = '/internal/reads/authenticate'
    expect(privateServer).toBeDefined()
    const route = locations(privateServer!).find((location) =>
      location.path.test(path)
    )
    expect(route).toBeDefined()
    expect(route?.body).toContain(
      'if ($request_method != POST) { return 405; }'
    )
    expect(route?.body).toContain(
      'proxy_pass http://users_authorization_backend;'
    )
    expect(publicServers).toHaveLength(2)
    for (const server of publicServers) {
      expect(
        locations(server).some((location) => location.path.test(path))
      ).toBe(false)
      expect(server).toMatch(/(?:location \/ \{ )?return 404;/)
    }
  })
})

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
  headers: Record<string, string | undefined> = {},
  listener: 'private' | 'public' = 'private',
  socket = {
    localAddress: '10.0.1.5',
    localPort: listener === 'public' ? 8080 : 4002
  }
) {
  const res = Object.assign(new EventEmitter(), {
    writeHead: vi.fn(),
    end: vi.fn(),
    destroy: vi.fn(),
    headersSent: false
  })
  const server = listener === 'public' ? host.publicServer : host.server
  if (!server) throw new Error('Listener unavailable')
  server.emit(
    'request',
    {
      url,
      method,
      headers: { host: hostname, ...headers },
      socket
    } as IncomingMessage,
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
    ['/connections/banner-start', 'POST'],
    ['/connections/banner-start', 'OPTIONS'],
    ['/connections/banner-completion', 'POST'],
    ['/connections/banner-completion', 'OPTIONS'],
    ['/connection-completion', 'POST'],
    ['/connections/abc/disconnect', 'POST'],
    ['/connections/abc/name', 'POST'],
    ['/connections/abc/name', 'OPTIONS']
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
    '/internal/reads/authenticate',
    '/internal/reads/exchange',
    '/internal/operations',
    '/token/introspection',
    '/health',
    '/.well-known/apollo/server-health',
    '/unrecognized',
    '/auth/uid/extra',
    '/connections/abc/unknown',
    '/connections/active-edit/extra',
    '/connections/banner-start/extra',
    '/connections/banner-completion/extra',
    '/connections/abc/delete',
    '/connections/abc/delete/extra',
    '/connections/abc/name/extra'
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

  it.each([
    '/reg',
    '/token',
    '/connections',
    '/connections/active-edit',
    '/connections/banner-start',
    '/connections/banner-completion',
    '/connections/abc/name',
    '/interaction/id/details'
  ])('rejects the wrong public method for %s', async (url) => {
    const { dependencies, authorization } = fixture()
    host = await createUsersHost(dependencies)
    expect(request(host, url).writeHead).toHaveBeenCalledWith(
      405,
      expect.any(Object)
    )
    expect(authorization.handler).not.toHaveBeenCalled()
  })

  it.each([
    '/internal/reads/authenticate',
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

  it.each([
    '/internal/unknown',
    '/internal/reads/unknown',
    '/auth',
    '/token',
    '/connections/active-edit',
    '/connections/banner-start',
    '/connections/banner-completion'
  ])(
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
    '/connections/abc/%64elete',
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
    expect(host.publicServer).toBeUndefined()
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

describe('dedicated public Users listener', () => {
  let host: Awaited<ReturnType<typeof createUsersHost>> | undefined
  function dualFixture() {
    const result = fixture()
    result.dependencies.embedded = {
      ...result.dependencies.embedded!,
      publicPort: 8080,
      gatewayHost: 'api-users.stage.internal:4002'
    }
    return result
  }

  afterEach(async () => {
    await host?.close()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function mockListening() {
    vi.spyOn(Server.prototype, 'listen').mockImplementation(function (
      this: Server,
      ...args: unknown[]
    ) {
      const callback = args.at(-1)
      if (typeof callback === 'function') callback()
      return this
    })
  }

  it.each([
    ['/connections/active-edit', 'POST'],
    ['/connections/active-edit', 'OPTIONS'],
    ['/connections/banner-start', 'POST'],
    ['/connections/banner-start', 'OPTIONS'],
    ['/connections/banner-completion', 'POST'],
    ['/connections/banner-completion', 'OPTIONS'],
    ['/connections/abc/name', 'POST'],
    ['/connections/abc/name', 'OPTIONS']
  ])('mounts management %s %s on the public socket', async (url, method) => {
    const { dependencies, authorization } = dualFixture()
    host = await createUsersHost(dependencies)
    const response = request(host, url, 'issuer.example', method, {}, 'public')
    expect(authorization.handler).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url, method }),
      response
    )
    expect(dependencies.graphql).not.toHaveBeenCalled()
    response.emit('close')
  })

  it('drains the private listener when the public listener becomes unavailable', async () => {
    mockListening()
    const { dependencies } = dualFixture()
    host = await createUsersHost(dependencies)
    await host.listen(4002, '0.0.0.0')
    host.publicServer!.emit('close')
    expect(
      request(host, '/.well-known/apollo/server-health', 'users.internal')
        .writeHead
    ).toHaveBeenCalledWith(503, expect.any(Object))
    await host.settle()
    expect(dependencies.onError).toHaveBeenCalledOnce()
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
  })

  it('handles a private listener failure while the public bind is pending', async () => {
    mockListening()
    const { dependencies } = dualFixture()
    host = await createUsersHost(dependencies)
    vi.spyOn(host.publicServer!, 'listen').mockImplementation(function (
      this: Server
    ) {
      queueMicrotask(() =>
        host!.server.emit('error', new Error('private listener unavailable'))
      )
      return this
    })
    await expect(host.listen(4002, '0.0.0.0')).rejects.toThrow(
      'private listener unavailable'
    )
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
  })

  it('preserves request timeouts and distrusts forwarded Host on both ports', async () => {
    vi.useFakeTimers()
    const { dependencies, authorization } = dualFixture()
    host = await createUsersHost(dependencies)
    for (const listener of ['private', 'public'] as const) {
      const server = listener === 'public' ? host.publicServer! : host.server
      expect(server.requestTimeout).toBe(10000)
      expect(server.headersTimeout).toBe(10000)
      expect(server.maxConnections).toBe(128)
      const hostname =
        listener === 'public' ? 'issuer.example' : 'users.internal'
      const url = listener === 'public' ? '/token' : '/internal/reads/exchange'
      for (const headers of [
        { forwarded: `host=${hostname}` },
        { 'x-forwarded-host': hostname }
      ]) {
        expect(
          request(host, url, hostname, 'POST', headers, listener).writeHead
        ).toHaveBeenCalledWith(400, expect.any(Object))
      }
      const response = request(host, url, hostname, 'POST', {}, listener)
      await vi.advanceTimersByTimeAsync(10000)
      expect(response.destroy).toHaveBeenCalledOnce()
      response.emit('close')
    }
    expect(authorization.handler).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['/graphql', 'POST', 'issuer.example', 404],
    ['/token/introspection', 'POST', 'issuer.example', 404],
    ['/internal/reads/exchange', 'POST', 'issuer.example', 404],
    ['/health', 'GET', 'issuer.example', 404],
    ['/unknown', 'GET', 'issuer.example', 404],
    ['/token', 'GET', 'issuer.example', 405],
    ['/auth/../token', 'POST', 'issuer.example', 400],
    ['/token', 'POST', 'users.internal', 400],
    ['/token', 'POST', 'api-users.stage.internal:4002', 400],
    ['/token', 'POST', 'attacker.example', 400]
  ])(
    'denies public %s %s with Host %s',
    async (url, method, hostname, status) => {
      const { dependencies, authorization } = dualFixture()
      host = await createUsersHost(dependencies)
      expect(
        request(
          host,
          url,
          hostname,
          method,
          { authorization: 'Bearer service' },
          'public'
        ).writeHead
      ).toHaveBeenCalledWith(status, expect.any(Object))
      expect(authorization.handler).not.toHaveBeenCalled()
      expect(dependencies.graphql).not.toHaveBeenCalled()
    }
  )

  it.each(['private', 'public'] as const)(
    'accepts only the matching target-IP GET probe on the %s socket',
    async (listener) => {
      mockListening()
      const { dependencies, authorization } = dualFixture()
      host = await createUsersHost(dependencies)
      await host.listen(4002, '0.0.0.0')
      const probePath = '/.well-known/apollo/server-health'
      const port = listener === 'public' ? 8080 : 4002
      for (const hostname of ['10.0.1.5', `10.0.1.5:${port}`]) {
        const response = request(host, probePath, hostname, 'GET', {}, listener)
        await vi.waitFor(() =>
          expect(response.writeHead).toHaveBeenCalledWith(
            200,
            expect.any(Object)
          )
        )
      }
      for (const [url, method, hostname] of [
        [probePath, 'POST', `10.0.1.5:${port}`],
        [`${probePath}/`, 'GET', `10.0.1.5:${port}`],
        [`${probePath}?x=1`, 'GET', `10.0.1.5:${port}`],
        ['/health', 'GET', `10.0.1.5:${port}`],
        ['/token', 'POST', `10.0.1.5:${port}`],
        ['/graphql', 'POST', `10.0.1.5:${port}`],
        ['/internal/reads/exchange', 'POST', `10.0.1.5:${port}`],
        [probePath, 'GET', '10.0.1.6'],
        [probePath, 'GET', `10.0.1.5:${listener === 'public' ? 4002 : 8080}`]
      ]) {
        expect(
          request(host, url, hostname, method, {}, listener).writeHead
        ).toHaveBeenCalledWith(400, expect.any(Object))
      }
      expect(
        request(host, probePath, `10.0.1.5:${port}`, 'GET', {}, listener, {
          localAddress: '10.0.1.5',
          localPort: 9999
        }).writeHead
      ).toHaveBeenCalledWith(400, expect.any(Object))
      expect(authorization.handler).not.toHaveBeenCalled()
      expect(dependencies.graphql).not.toHaveBeenCalled()
    }
  )

  it('reports shared readiness, startup and drain on both ports', async () => {
    mockListening()
    const { dependencies, authorization, stopWorkers } = dualFixture()
    host = await createUsersHost(dependencies)
    const probePath = '/.well-known/apollo/server-health'
    expect(
      request(host, probePath, '10.0.1.5', 'GET', {}, 'public').writeHead
    ).toHaveBeenCalledWith(503, expect.any(Object))
    await host.listen(4002, '0.0.0.0')
    expect(host.server.listen).toHaveBeenCalledWith(
      4002,
      '0.0.0.0',
      expect.any(Function)
    )
    expect(host.publicServer!.listen).toHaveBeenCalledWith(
      8080,
      '0.0.0.0',
      expect.any(Function)
    )
    for (const listener of ['private', 'public'] as const) {
      authorization.ready.mockRejectedValueOnce(
        new Error('authority unavailable')
      )
      const failedAuthority = request(
        host,
        probePath,
        '10.0.1.5',
        'GET',
        {},
        listener
      )
      await vi.waitFor(() =>
        expect(failedAuthority.writeHead).toHaveBeenCalledWith(
          503,
          expect.any(Object)
        )
      )
      vi.mocked(dependencies.checkReady).mockRejectedValueOnce(
        new Error('users unavailable')
      )
      const failedUsers = request(
        host,
        probePath,
        '10.0.1.5',
        'GET',
        {},
        listener
      )
      await vi.waitFor(() =>
        expect(failedUsers.writeHead).toHaveBeenCalledWith(
          503,
          expect.any(Object)
        )
      )
    }
    const closePrivate = vi.spyOn(host.server, 'close')
    const closePublic = vi.spyOn(host.publicServer!, 'close')
    const closing = host.close()
    for (const listener of ['private', 'public'] as const) {
      expect(
        request(host, probePath, '10.0.1.5', 'GET', {}, listener).writeHead
      ).toHaveBeenCalledWith(503, expect.any(Object))
    }
    await expect(closing).resolves.toBe(true)
    expect(closePrivate).toHaveBeenCalledOnce()
    expect(closePublic).toHaveBeenCalledOnce()
    expect(authorization.start).toHaveBeenCalledOnce()
    expect(stopWorkers).toHaveBeenCalledOnce()
    expect(dependencies.disconnect).toHaveBeenCalledOnce()
  })

  it.each(['private', 'public'] as const)(
    'closes both listeners and shared dependencies if the %s bind fails',
    async (listener) => {
      mockListening()
      const { dependencies, stopWorkers } = dualFixture()
      host = await createUsersHost(dependencies)
      const failed = listener === 'public' ? host.publicServer! : host.server
      vi.spyOn(failed, 'listen').mockImplementation(function (this: Server) {
        queueMicrotask(() => this.emit('error', new Error('EADDRINUSE')))
        return this
      })
      const closePrivate = vi.spyOn(host.server, 'close')
      const closePublic = vi.spyOn(host.publicServer!, 'close')
      await expect(host.listen(4002, '0.0.0.0')).rejects.toThrow('EADDRINUSE')
      expect(closePrivate).toHaveBeenCalledOnce()
      expect(closePublic).toHaveBeenCalledOnce()
      expect(stopWorkers).toHaveBeenCalledOnce()
      expect(dependencies.disconnect).toHaveBeenCalledOnce()
    }
  )

  it.each([
    {
      headers: { 'content-length': '16385' },
      chunks: [Buffer.alloc(16385)],
      allowed: false
    },
    {
      headers: { 'transfer-encoding': 'chunked' },
      chunks: [Buffer.alloc(8192), Buffer.alloc(8193)],
      allowed: false
    },
    {
      headers: { 'content-length': '16384' },
      chunks: [Buffer.alloc(16384, 'a')],
      allowed: true
    },
    {
      headers: { 'transfer-encoding': 'chunked' },
      chunks: [Buffer.alloc(8192, 'a'), Buffer.alloc(8192, 'a')],
      allowed: true
    }
  ])(
    'enforces the public 16 KiB body limit before dispatch: $headers, allowed=$allowed',
    async ({ headers, chunks, allowed }) => {
      const { dependencies, authorization } = dualFixture()
      host = await createUsersHost(dependencies)
      const input = Object.assign(Readable.from(chunks), {
        url: '/token',
        method: 'POST',
        headers: {
          host: 'issuer.example',
          'x-forwarded-proto': 'http,attacker',
          ...headers
        },
        socket: { localAddress: '10.0.1.5', localPort: 8080 }
      })
      const response = Object.assign(new EventEmitter(), {
        writeHead: vi.fn(),
        end: vi.fn(),
        destroy: vi.fn(),
        headersSent: false
      })
      host.publicServer!.emit('request', input, response)
      if (!allowed) {
        await vi.waitFor(() =>
          expect(response.writeHead).toHaveBeenCalledWith(
            413,
            expect.any(Object)
          )
        )
        expect(authorization.handler).not.toHaveBeenCalled()
      } else {
        await vi.waitFor(() =>
          expect(authorization.handler).toHaveBeenCalledOnce()
        )
        const forwarded = authorization.handler.mock
          .calls[0][0] as IncomingMessage
        expect(forwarded.headers['x-forwarded-proto']).toBe('https')
        expect(forwarded.headers['transfer-encoding']).toBeUndefined()
        expect(forwarded.headers['content-length']).toBe('16384')
        const body: Buffer[] = []
        for await (const chunk of forwarded) body.push(Buffer.from(chunk))
        expect(Buffer.concat(body).equals(Buffer.alloc(16384, 'a'))).toBe(true)
      }
      response.emit('close')
    }
  )

  it('routes public OAuth only on the public socket and preserves private credentials', async () => {
    const { dependencies, authorization } = dualFixture()
    host = await createUsersHost(dependencies)
    const response = request(
      host,
      '/token',
      'issuer.example',
      'POST',
      {},
      'public'
    )
    expect(authorization.handler).toHaveBeenCalledOnce()
    response.emit('close')
    authorization.handler.mockClear()
    expect(
      request(host, '/token', 'issuer.example', 'POST').writeHead
    ).toHaveBeenCalledWith(400, expect.any(Object))
    expect(authorization.handler).not.toHaveBeenCalled()
    const privateResponse = request(
      host,
      '/internal/reads/exchange',
      'users.internal',
      'POST',
      { authorization: 'Bearer service' }
    )
    expect(authorization.handler).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer service' })
      }),
      privateResponse
    )
    privateResponse.emit('close')
  })

  it('passes the existing Gateway GraphQL request to Yoga without granting authority access', async () => {
    const { dependencies, authorization } = dualFixture()
    host = await createUsersHost(dependencies)
    request(host, '/graphql', 'api-users.stage.internal:4002', 'POST', {
      'x-hive-signature': 'existing-hmac',
      'x-forwarded-for': 'gateway-ip'
    })
    await vi.waitFor(() =>
      expect(dependencies.graphql).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-hive-signature': 'existing-hmac',
            'x-forwarded-for': 'gateway-ip'
          })
        }),
        expect.any(Object)
      )
    )
    expect(
      request(
        host,
        '/internal/reads/exchange',
        'api-users.stage.internal:4002',
        'POST'
      ).writeHead
    ).toHaveBeenCalledWith(404, expect.any(Object))
    expect(authorization.handler).not.toHaveBeenCalled()
  })
})
