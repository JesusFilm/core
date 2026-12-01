import { createServer } from 'node:http'

import pino from 'pino'

import {
  type AuthorizationDependencies,
  createAuthorization
} from './authorization'
import type { AuthConfig } from './config'

export type RuntimeDependencies = AuthorizationDependencies

// Compatibility host. Embedders use createAuthorization without transferring
// listener, scheduler, signal handler or database ownership to it.
export async function createRuntime(
  config: AuthConfig,
  dependencies: RuntimeDependencies
) {
  const logger =
    dependencies.logger ?? pino({ name: 'api-auth', base: undefined })
  const authorization = createAuthorization(config, { ...dependencies, logger })
  try {
    await authorization.start()
  } catch (error) {
    await authorization.stop()
    throw error
  }
  const server = createServer(authorization.handler)
  server.requestTimeout = 10000
  server.headersTimeout = 10000
  server.maxConnections = 128
  const maintenance = setInterval(() => {
    void authorization
      .maintain()
      .catch(() => logger.error({ event: 'cleanup_unavailable' }))
  }, 60000)
  maintenance.unref()
  let closing: Promise<boolean> | undefined
  return {
    server,
    provider: authorization.provider,
    stop: authorization.stop,
    close(): Promise<boolean> {
      if (closing) return closing
      clearInterval(maintenance)
      const stopped = authorization.stop(AbortSignal.timeout(10000))
      closing = (async () => {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => server.closeAllConnections(), 10000)
          timer.unref()
          server.close(() => {
            clearTimeout(timer)
            resolve()
          })
        })
        return stopped
      })()
      return closing
    }
  }
}
