import { IncomingMessage, type ServerResponse, createServer } from 'node:http'
import { isIP } from 'node:net'

import type { createAuthorization } from '@core/agent-authorization'

import { authorizationRoute, canonicalRequestPath } from './authorizationRoutes'
import { bindMcpAccountRetirement } from './schema/userDelete/service/retireMcpAccount'

type Authorization = Pick<
  ReturnType<typeof createAuthorization>,
  'handler' | 'start' | 'maintain' | 'stop' | 'ready' | 'retireAccount'
>
export interface UsersHostDependencies {
  graphql(req: IncomingMessage, res: ServerResponse): unknown
  checkReady(): Promise<void>
  startWorkers(): Promise<() => Promise<void>>
  disconnect(): Promise<void>
  onError(): void
  embedded?: {
    authorization: Authorization
    publicHost: string
    privateHost: string
    publicPort?: number
    gatewayHost?: string
  }
}

export async function createUsersHost(dependencies: UsersHostDependencies) {
  const { embedded } = dependencies
  let draining = false
  let closing: Promise<boolean> | undefined
  let maintenance: NodeJS.Timeout | undefined
  let stopWorkers: (() => Promise<void>) | undefined
  let unbindRetirement: (() => void) | undefined
  let settled: Promise<void> | undefined
  let listeningReady = embedded?.publicPort === undefined
  let privatePort = 4002
  const reply = (res: ServerResponse, status: number) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(status === 413 ? { Connection: 'close' } : {})
    })
    res.end(
      JSON.stringify({ status: status === 200 ? 'ready' : 'unavailable' })
    )
  }
  const publicBody = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    const rejectSize = () => {
      reply(res, 413)
      req.resume()
    }
    if (Number(req.headers['content-length']) > 16384) return rejectSize()
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.from(chunk as Uint8Array)
        size += bytes.length
        if (size > 16384) return rejectSize()
        chunks.push(bytes)
      }
      if (res.destroyed) return
      if (draining) return reply(res, 503)
      // Buffer before invoking the provider, including chunked bodies. Replay the
      // bounded body with the original transport and HTTP metadata for Koa.
      const headers = { ...req.headers, 'content-length': String(size) }
      delete headers['transfer-encoding']
      const bounded = new IncomingMessage(req.socket)
      Object.assign(bounded, {
        method: req.method,
        url: req.url,
        headers,
        rawHeaders: Object.entries(headers).flatMap(([name, value]) =>
          value === undefined
            ? []
            : [value].flat().flatMap((entry) => [name, entry])
        ),
        trailers: req.trailers,
        rawTrailers: req.rawTrailers,
        httpVersion: req.httpVersion,
        httpVersionMajor: req.httpVersionMajor,
        httpVersionMinor: req.httpVersionMinor,
        complete: true
      })
      bounded.push(Buffer.concat(chunks))
      bounded.push(null)
      embedded!.authorization.handler(bounded, res)
    } catch {
      if (!res.destroyed && !res.headersSent) reply(res, 400)
    }
  }
  const handler =
    (visibility: 'private' | 'public') =>
    (req: IncomingMessage, res: ServerResponse): void => {
      if (draining) return reply(res, 503)
      if (req.headers['x-forwarded-host'] || req.headers.forwarded)
        return reply(res, 400)
      const path = canonicalRequestPath(req.url)
      if (!path) return reply(res, 400)
      const publicRequest =
        embedded &&
        (visibility === 'public' ||
          (embedded.publicPort === undefined &&
            req.headers.host === embedded.publicHost))
      const readinessPath = '/.well-known/apollo/server-health'
      const address = req.socket?.localAddress
      const port = visibility === 'public' ? embedded?.publicPort : privatePort
      const probeHost =
        address && isIP(address) && req.socket.localPort === port
          ? isIP(address) === 6
            ? `[${address}]`
            : address
          : undefined
      const probe =
        req.method === 'GET' &&
        req.url === readinessPath &&
        probeHost &&
        (req.headers.host === probeHost ||
          req.headers.host === `${probeHost}:${port}`)
      const gatewayRequest =
        embedded?.publicPort !== undefined &&
        req.headers.host === embedded.gatewayHost
      const expectedHost = publicRequest
        ? embedded?.publicHost
        : embedded?.privateHost
      if (
        embedded &&
        req.headers.host !== expectedHost &&
        !(visibility === 'private' && gatewayRequest) &&
        !probe
      )
        return reply(res, 400)
      if (
        path === readinessPath &&
        req.method === 'GET' &&
        (!publicRequest || visibility === 'public')
      ) {
        if (!listeningReady) return reply(res, 503)
        void Promise.all([
          dependencies.checkReady(),
          embedded?.authorization.ready()
        ]).then(
          () => reply(res, draining ? 503 : 200),
          () => reply(res, 503)
        )
        return
      }
      const route =
        embedded && !gatewayRequest
          ? authorizationRoute(
              path,
              req.method ?? '',
              publicRequest ? 'public' : 'private'
            )
          : 'unknown'
      if (route === 'method') return reply(res, 405)
      if (route === 'allowed' && embedded) {
        const timer = setTimeout(() => res.destroy(), 10000)
        timer.unref()
        res.once('close', () => clearTimeout(timer))
        if (visibility === 'public') req.headers['x-forwarded-proto'] = 'https'
        if (
          visibility === 'public' &&
          (req.headers['content-length'] !== undefined ||
            req.headers['transfer-encoding'] !== undefined)
        ) {
          void publicBody(req, res)
          return
        }
        embedded.authorization.handler(req, res)
        return
      }
      if (publicRequest) return reply(res, 404)
      if (path === '/health' && req.method === 'GET') return reply(res, 200)
      if (path !== '/graphql') return reply(res, 404)
      // Yoga retains gateway HMAC, forwarded identity and interop validation.
      void Promise.resolve()
        .then(() => dependencies.graphql(req, res))
        .catch(() => {
          dependencies.onError()
          if (!res.headersSent) reply(res, 503)
          else res.destroy()
        })
    }
  const server = createServer(handler('private'))
  const publicServer =
    embedded?.publicPort !== undefined
      ? createServer(handler('public'))
      : undefined
  const servers = publicServer ? [server, publicServer] : [server]
  for (const listener of servers) {
    listener.requestTimeout = 10000
    listener.headersTimeout = 10000
    listener.maxConnections = 128
  }
  try {
    await embedded?.authorization.start()
    if (embedded)
      unbindRetirement = bindMcpAccountRetirement(
        embedded.authorization.retireAccount
      )
    stopWorkers = await dependencies.startWorkers()
    if (embedded) {
      maintenance = setInterval(() => {
        void embedded.authorization
          .maintain()
          .catch(() => dependencies.onError())
      }, 60000)
      maintenance.unref()
    }
  } catch (error) {
    await Promise.allSettled([embedded?.authorization.stop(), stopWorkers?.()])
    unbindRetirement?.()
    await dependencies.disconnect()
    throw error
  }
  return {
    server,
    publicServer,
    async listen(port: number, hostname: string): Promise<void> {
      privatePort = port
      listeningReady = false
      let started = false
      const failed = new Promise<never>((_resolve, reject) => {
        for (const listener of servers) {
          const unavailable = (error?: Error) => {
            if (draining) return
            if (!started) {
              reject(error ?? new Error('Users listener closed during startup'))
              return
            }
            dependencies.onError()
            void this.close().catch(() => dependencies.onError())
          }
          listener.on('error', unavailable)
          listener.once('close', unavailable)
        }
      })
      try {
        await Promise.race([
          failed,
          (async () => {
            for (const listener of servers) {
              if (draining) throw new Error('Users stopped during startup')
              await new Promise<void>((resolve) => {
                listener.listen(
                  listener === publicServer ? embedded!.publicPort! : port,
                  hostname,
                  resolve
                )
              })
            }
          })()
        ])
        started = true
        listeningReady = true
      } catch (error) {
        await this.close()
        throw error
      }
    },
    close(): Promise<boolean> {
      if (closing) return closing
      draining = true
      clearInterval(maintenance)
      const stopped = embedded?.authorization.stop(AbortSignal.timeout(10000))
      const transportsClosed = Promise.all(
        servers.map(
          (listener) =>
            new Promise<void>((resolve) => {
              const timer = setTimeout(
                () => listener.closeAllConnections(),
                10000
              )
              timer.unref()
              listener.close(() => {
                clearTimeout(timer)
                resolve()
              })
            })
        )
      )
      settled = (async () => {
        const results = await Promise.allSettled([
          transportsClosed,
          embedded?.authorization.stop(),
          Promise.resolve().then(() => stopWorkers?.())
        ])
        unbindRetirement?.()
        await dependencies.disconnect()
        if (results.some((result) => result.status === 'rejected'))
          throw new Error('Users shutdown failed')
      })()
      void settled.catch(() => dependencies.onError())
      closing = (async () => {
        await transportsClosed
        const drained = (await stopped) ?? true
        // A transport timeout cannot settle accepted durable authority work.
        if (!drained) return false
        await settled
        return true
      })()
      return closing
    },
    async settle(): Promise<void> {
      await settled
    }
  }
}
