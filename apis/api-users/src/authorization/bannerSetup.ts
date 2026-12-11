import { z } from 'zod'

import type { AuthConfig } from './config'
import type { Identity } from './identity'
import {
  type Database,
  type IdentityEvidence,
  captureGates,
  databaseTime,
  lockGates
} from './store'

const model = 'AgentBannerSetup'
const attempt = z.object({
  userId: z.string(),
  createdAt: z.string(),
  startedAt: z.number(),
  connections: z.array(
    z.object({
      id: z.string(),
      grantId: z.string(),
      mode: z.string(),
      active: z.boolean()
    })
  )
})

/** Banner intent is separate from the one-time, verified-read setup toast. */
export function createBannerSetup(
  config: AuthConfig,
  db: Database,
  identity: Identity
) {
  return {
    async start(evidence: IdentityEvidence, attemptId: string): Promise<void> {
      await identity.check(evidence)
      const gates = await captureGates(db, [`account:${evidence.userId}`])
      await db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        const now = await databaseTime(tx)
        const connections = await tx.userAIAgent.findMany({
          where: {
            userId: evidence.userId,
            environment: config.AUTH_ENVIRONMENT,
            firebaseCreatedAt: evidence.createdAt
          }
        })
        const payload = {
          userId: evidence.userId,
          createdAt: evidence.createdAt,
          startedAt: now.getTime(),
          connections: connections.map((connection) => ({
            id: connection.id,
            grantId: connection.grantId,
            mode: connection.mode,
            active:
              !connection.revokedAt &&
              !connection.credentialsPending &&
              connection.expiresAt > now
          }))
        }
        const record = await tx.oAuthArtifact.upsert({
          where: { model_id: { model, id: attemptId } },
          create: {
            model,
            id: attemptId,
            payload,
            expiresAt: new Date(now.getTime() + 3600000)
          },
          update: {}
        })
        const stored = attempt.parse(record.payload)
        if (
          stored.userId !== evidence.userId ||
          stored.createdAt !== evidence.createdAt ||
          record.consumedAt ||
          !record.expiresAt ||
          record.expiresAt <= now
        )
          throw new Error('Setup attempt unavailable')
      })
    },
    async complete(
      evidence: IdentityEvidence,
      attemptId: string
    ): Promise<{ completed: boolean; connectionId?: string; mode?: string }> {
      await identity.check(evidence)
      const connections = await db.userAIAgent.findMany({
        where: {
          userId: evidence.userId,
          environment: config.AUTH_ENVIRONMENT,
          firebaseCreatedAt: evidence.createdAt
        }
      })
      const gates = await captureGates(db, [
        `account:${evidence.userId}`,
        ...connections.map((connection) => `connection:${connection.id}`)
      ])
      return db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "OAuthArtifact" WHERE model = ${model} AND id = ${attemptId} FOR UPDATE`
        const record = await tx.oAuthArtifact.findUnique({
          where: { model_id: { model, id: attemptId } }
        })
        const parsed = attempt.safeParse(record?.payload)
        const now = await databaseTime(tx)
        if (
          !record ||
          !parsed.success ||
          record.consumedAt ||
          !record.expiresAt ||
          record.expiresAt <= now
        )
          return { completed: false }
        const started = parsed.data
        if (
          started.userId !== evidence.userId ||
          started.createdAt !== evidence.createdAt ||
          started.startedAt > now.getTime()
        )
          return { completed: false }
        for (const observed of connections) {
          await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${observed.id} FOR SHARE`
          const connection = await tx.userAIAgent.findUnique({
            where: { id: observed.id }
          })
          if (
            !connection ||
            connection.userId !== evidence.userId ||
            connection.firebaseCreatedAt !== evidence.createdAt ||
            connection.environment !== config.AUTH_ENVIRONMENT ||
            connection.revokedAt ||
            connection.credentialsPending ||
            connection.expiresAt <= now
          )
            continue
          const previous = started.connections.find(
            (item) => item.id === connection.id
          )
          if (
            previous &&
            (previous.grantId === connection.grantId ||
              (previous.active &&
                !(previous.mode === 'view' && connection.mode === 'edit')))
          )
            continue
          const pending = await tx.connectionChange.findFirst({
            where: { connectionId: connection.id, status: 'pending' }
          })
          if (pending) continue
          const verified = await tx.oAuthArtifact.findFirst({
            where: {
              model: 'AgentCompletion',
              grantId: connection.grantId,
              expiresAt: { gt: now },
              AND: [
                { payload: { path: ['userId'], equals: evidence.userId } },
                {
                  payload: { path: ['createdAt'], equals: evidence.createdAt }
                },
                { payload: { path: ['connectionId'], equals: connection.id } },
                { payload: { path: ['version'], equals: connection.version } },
                {
                  payload: {
                    path: ['verifiedAt'],
                    gte: started.startedAt,
                    lte: now.getTime()
                  }
                }
              ]
            }
          })
          // Stock clients can exchange credentials without the helper's read
          // callback. Its durable metadata survives code expiry and toast ack.
          const exchanged = verified
            ? null
            : await tx.oAuthArtifact.findFirst({
                where: {
                  model: 'AgentCredentialExchange',
                  grantId: connection.grantId,
                  expiresAt: { gt: now },
                  AND: [
                    { payload: { path: ['userId'], equals: evidence.userId } },
                    {
                      payload: {
                        path: ['createdAt'],
                        equals: evidence.createdAt
                      }
                    },
                    {
                      payload: { path: ['connectionId'], equals: connection.id }
                    },
                    {
                      payload: {
                        path: ['clientId'],
                        equals: connection.clientId
                      }
                    },
                    {
                      payload: { path: ['version'], equals: connection.version }
                    },
                    {
                      payload: {
                        path: ['exchangedAt'],
                        gte: started.startedAt,
                        lte: now.getTime()
                      }
                    }
                  ]
                }
              })
          if (!verified && !exchanged) continue
          const consumed = await tx.oAuthArtifact.updateMany({
            where: { model, id: attemptId, consumedAt: null },
            data: { consumedAt: now }
          })
          return consumed.count === 1
            ? {
                completed: true,
                connectionId: connection.id,
                mode: connection.mode
              }
            : { completed: false }
        }
        return { completed: false }
      })
    }
  }
}
