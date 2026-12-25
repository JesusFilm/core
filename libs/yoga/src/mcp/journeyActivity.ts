import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@core/prisma/journeys/client'

export interface JourneyActivityIdentity {
  journeyId: string
  connectionId: string
  actorId: string
  clientId: string
  grantVersion: number
  aiEditingGeneration: bigint
}

/** A worker owns this lease only while its operation is running. */
export async function beginJourneyActivityOperation(
  db: PrismaClient,
  identity: JourneyActivityIdentity,
  now: () => Date = () => new Date()
): Promise<() => Promise<void>> {
  const id = randomUUID()
  const expiresAt = () => new Date(now().getTime() + 90_000)
  try {
    await db.mcpJourneyActivityOperation.create({
      data: { id, ...identity, expiresAt: expiresAt() }
    })
  } catch {
    return async () => undefined
  }
  let stopped = false
  let renewal: Promise<unknown> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    timer = setTimeout(() => {
      renewal = Promise.resolve(
        db.mcpJourneyActivityOperation.upsert({
          where: { id },
          create: { id, ...identity, expiresAt: expiresAt() },
          update: { expiresAt: expiresAt() }
        })
      )
        .catch(() => undefined)
        .finally(() => {
          if (!stopped) schedule()
        })
    }, 30_000)
    timer.unref?.()
  }
  schedule()
  return async () => {
    stopped = true
    clearTimeout(timer)
    await renewal
    await Promise.resolve(
      db.mcpJourneyActivityOperation.deleteMany({ where: { id } })
    ).catch(() => undefined)
  }
}
