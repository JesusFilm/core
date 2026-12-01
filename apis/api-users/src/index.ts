import { serverHost } from '@core/yoga/serverHost'

import { prisma } from '@core/prisma/users/client'

import { readUsersAuthorizationConfig } from './authorizationConfig'
import { logger } from './logger'
import { createUsersHost } from './server'
import { closeWorkerQueues, startWorkers } from './workers/server'
import { yoga } from './yoga'

async function main(): Promise<void> {
  const settings = readUsersAuthorizationConfig(process.env)
  const embedded = settings
    ? (
        await import(
          /* webpackChunkName: 'agent-authorization' */ './authorization'
        )
      ).createUsersAuthorization(settings)
    : undefined
  const host = await createUsersHost({
    graphql: yoga,
    checkReady: async () => {
      await prisma.$queryRaw`SELECT 1`
    },
    startWorkers,
    disconnect: async () => {
      await embedded?.disconnect()
      await prisma.$disconnect()
    },
    onError: () => logger.error({ event: 'users_host_unavailable' }),
    embedded:
      embedded && settings
        ? { ...settings, authorization: embedded.authorization }
        : undefined
  })
  const port = 4002
  try {
    await new Promise<void>((resolve, reject) => {
      host.server.once('error', reject)
      host.server.listen(port, serverHost(process.env), () => {
        host.server.off('error', reject)
        resolve()
      })
    })
  } catch (error) {
    await host.close()
    throw error
  }
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      void host
        .close()
        .then((drained) => {
          if (!drained) {
            logger.error({ event: 'shutdown_pending' })
            process.exitCode = 1
            return host.settle()
          }
        })
        .catch(() => {
          process.exitCode = 1
        })
    })
  logger.info({ module: 'server', port }, 'waiting for requests')
}

void main().catch(async () => {
  logger.error({ event: 'startup_failed' })
  process.exitCode = 1
  await closeWorkerQueues()
  await prisma.$disconnect()
})
