import {
  type IncomingMessage,
  type ServerResponse,
  createServer
} from 'node:http'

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
  const reply = (res: ServerResponse, status: number) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    })
    res.end(
      JSON.stringify({ status: status === 200 ? 'ready' : 'unavailable' })
    )
  }
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    if (draining) return reply(res, 503)
    if (req.headers['x-forwarded-host'] || req.headers.forwarded)
      return reply(res, 400)
    const path = canonicalRequestPath(req.url)
    if (!path) return reply(res, 400)
    const publicRequest = embedded && req.headers.host === embedded.publicHost
    if (embedded && !publicRequest && req.headers.host !== embedded.privateHost)
      return reply(res, 400)
    const route = embedded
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
      embedded.authorization.handler(req, res)
      return
    }
    if (publicRequest) return reply(res, 404)
    if (path === '/health' && req.method === 'GET') return reply(res, 200)
    if (path === '/.well-known/apollo/server-health' && req.method === 'GET') {
      void Promise.all([
        dependencies.checkReady(),
        embedded?.authorization.ready()
      ]).then(
        () => reply(res, draining ? 503 : 200),
        () => reply(res, 503)
      )
      return
    }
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
  const server = createServer(handler)
  server.requestTimeout = 10000
  server.headersTimeout = 10000
  server.maxConnections = 128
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
    close(): Promise<boolean> {
      if (closing) return closing
      draining = true
      clearInterval(maintenance)
      const stopped = embedded?.authorization.stop(AbortSignal.timeout(10000))
      const transportsClosed = new Promise<void>((resolve) => {
        const timer = setTimeout(() => server.closeAllConnections(), 10000)
        timer.unref()
        server.close(() => {
          clearTimeout(timer)
          resolve()
        })
      })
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
