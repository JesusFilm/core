import { createPublicKey, randomUUID } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import pino, { type Logger } from 'pino'
import { z } from 'zod'

import {
  assertDynamicRequest,
  isDraftEditTool,
  isDynamicPolicy
} from '@core/yoga/mcp/accessPolicy'
import {
  type AuthoringTargeting,
  authoringTargeting
} from '@core/yoga/mcp/authoringContract'
import { isFileUpload } from '@core/yoga/mcp/mediaUploadContract'
import {
  assertRequestInputSize,
  fingerprint,
  isContentWrite,
  readRequest,
  sameSecret,
  signEnvelope,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { AuthConfig } from './config'
import { type Identity, IdentityIneligible } from './identity'
import { createMediaJobAuthority } from './mediaJobs'
import { assertOperationGates, captureOperationGates } from './operations'
import {
  AuthorizationChanged,
  type Database,
  audit,
  captureGates,
  databaseTime,
  lockGates
} from './store'
import { reconcileConnectionChanges } from './withdrawal'

const prepareInput = z
  .object({
    executorId: z.string().uuid(),
    credential: z.string().max(32768),
    stage: z.enum(['read', 'output']),
    resources: z
      .array(
        z
          .object({
            journeyId: z.string().max(200),
            teamId: z.string().max(200)
          })
          .strict()
      )
      .max(50),
    outputHash: z.string().length(64).optional(),
    media: z.boolean().optional()
  })
  .strict()

/** No remote call occurs inside the coordinator transaction. Lock order is
 * sorted gate IDs, then connection, sorted sender/participant IDs, then
 * permit. Accepted rows never expire. Cancelling a sender prevents new owner
 * acceptance; an accepted owner action still requires owning settlement.
 */
export function createReadAuthority(
  config: AuthConfig,
  db: Database,
  identity: Identity,
  provider: OidcProvider,
  logger: Pick<Logger, 'info'> = pino({
    name: 'users-authorization',
    base: undefined
  })
) {
  const mediaJobs = createMediaJobAuthority(config, db, identity)
  const key = config.AUTH_JWKS.keys.find((key) => key.kty === 'RSA')
  if (config.AUTH_EXCHANGE_CLIENT_SECRET && !key)
    throw new Error('RSA read signing key required')
  const trust =
    key && config.AUTH_READ_GATEWAY_AUDIENCE
      ? {
          issuer: config.AUTH_ISSUER,
          audience: config.AUTH_READ_GATEWAY_AUDIENCE,
          environment: config.AUTH_ENVIRONMENT,
          publicKey: createPublicKey({ key, format: 'jwk' }).export({
            format: 'jwk'
          })
        }
      : undefined

  async function connectionFor(credential: string) {
    if (!trust) throw new Error('Reads unavailable')
    const claims = verifyReadCredential(credential, trust)
    const connection = await db.userAIAgent.findUniqueOrThrow({
      where: { id: claims.connectionId }
    })
    if (
      !isDynamicPolicy(connection) ||
      connection.policy !== claims.policy ||
      connection.policyVersion !== claims.policyVersion ||
      connection.userId !== claims.subject ||
      connection.clientId !== claims.clientId ||
      (claims.scope === 'journeys:edit' && connection.mode !== 'edit') ||
      connection.version !== claims.grantVersion ||
      connection.environment !== config.AUTH_ENVIRONMENT ||
      connection.revokedAt ||
      !['view', 'edit'].includes(connection.mode)
    )
      throw new Error('Access denied')
    return { claims, connection }
  }

  return async (
    path: string,
    authorization: string,
    body: unknown
  ): Promise<unknown> => {
    if (path.startsWith('/internal/reads/media-jobs/'))
      return mediaJobs(path, authorization, body)
    if (
      !trust ||
      !key ||
      !config.AUTH_EXCHANGE_CLIENT_SECRET ||
      !config.AUTH_READ_OWNER_SECRET
    )
      throw new Error('Reads unavailable')
    const isMcp = sameSecret(
      authorization,
      `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`
    )
    const isOwner = sameSecret(
      authorization,
      `Bearer ${config.AUTH_READ_OWNER_SECRET}`
    )
    if (path === '/internal/reads/authenticate') {
      if (!isMcp) throw new Error('Access denied')
      const input = z
        .object({ token: z.string().min(1).max(4096) })
        .strict()
        .parse(body)
      const token = await provider.AccessToken.find(input.token)
      if (
        !token ||
        !token.grantId ||
        !token.exp ||
        token.aud !== config.AUTH_AUDIENCE
      )
        return { active: false }
      const connection = await db.userAIAgent.findUnique({
        where: { grantId: token.grantId }
      })
      const now = await databaseTime(db)
      if (
        !connection ||
        connection.userId !== token.accountId ||
        connection.clientId !== token.clientId ||
        connection.environment !== config.AUTH_ENVIRONMENT ||
        connection.revokedAt ||
        connection.expiresAt <= now ||
        token.exp * 1000 <= now.getTime()
      )
        return { active: false }
      try {
        await identity.check({
          userId: connection.userId,
          authTime: connection.firebaseAuthTime,
          createdAt: connection.firebaseCreatedAt
        })
      } catch (error) {
        if (error instanceof IdentityIneligible) return { active: false }
        throw error
      }
      return { active: true }
    }
    if (
      path === '/internal/reads/media-check' ||
      path === '/internal/reads/media-upload-check'
    ) {
      const upload = path === '/internal/reads/media-upload-check'
      if (
        !config.AUTH_READ_MEDIA_SECRET ||
        !sameSecret(authorization, `Bearer ${config.AUTH_READ_MEDIA_SECRET}`)
      )
        throw new Error('Access denied')
      const input = z
        .object({
          credential: z.string(),
          permitId: z.string().uuid(),
          request: readRequest.optional()
        })
        .strict()
        .parse(body)
      const { claims, connection } = await connectionFor(input.credential)
      if (upload) {
        if (
          !input.request ||
          !isFileUpload(input.request) ||
          fingerprint(input.request) !== claims.requestHash ||
          claims.scope !== 'journeys:edit'
        )
          throw new Error('Access denied')
        assertDynamicRequest(claims, input.request)
        await identity.check({
          userId: connection.userId,
          authTime: connection.firebaseAuthTime,
          createdAt: connection.firebaseCreatedAt
        })
      }
      return db.$transaction(async (tx) => {
        const permit = await tx.readPermit.findUniqueOrThrow({
          where: { id: input.permitId }
        })
        const gates = z
          .array(z.object({ id: z.string(), generation: z.number().int() }))
          .parse(permit.gates)
        if (!upload && !gates.some((gate) => gate.id === 'media:sources'))
          throw new Error('Access denied')
        if (upload) {
          assertOperationGates(gates)
          const request = input.request!
          if (
            !('journeyId' in request.input) ||
            !permit.journeyIds.includes(request.input.journeyId)
          )
            throw new Error('Access denied')
          const sender = await tx.readExecutor.findUniqueOrThrow({
            where: { id: claims.executorId }
          })
          const executor = await tx.readExecutor.findUniqueOrThrow({
            where: { id: permit.executorId }
          })
          if (
            sender.fencedAt ||
            sender.executor !== 'mcp' ||
            executor.fencedAt ||
            executor.executor !== permit.executor
          )
            throw new Error('Access denied')
        }
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${connection.id} FOR SHARE`
        const current = await tx.userAIAgent.findUniqueOrThrow({
          where: { id: connection.id }
        })
        const now = await databaseTime(tx)
        if (
          !['prepared', 'accepted'].includes(permit.status) ||
          permit.connectionId !== connection.id ||
          permit.requestHash !== claims.requestHash ||
          permit.requestId !== claims.requestId ||
          permit.grantVersion !== claims.grantVersion ||
          current.version !== claims.grantVersion ||
          !isDynamicPolicy(current) ||
          current.mode !== 'edit' ||
          claims.mode !== 'edit' ||
          current.revokedAt ||
          current.expiresAt <= now ||
          claims.expiresAt <= now.getTime()
        )
          throw new Error('Access denied')
        return {
          allowed: true,
          ...(!upload
            ? {
                generation: gates.find((gate) => gate.id === 'media:sources')!
                  .generation
              }
            : {})
        }
      })
    }
    if (path === '/internal/reads/purge-complete') {
      if (!isOwner) throw new Error('Access denied')
      const input = z
        .object({
          connectionId: z.string().min(1).max(200),
          requestedAt: z.string().datetime()
        })
        .strict()
        .parse(body)
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${input.connectionId} FOR SHARE`
        const connection = await tx.userAIAgent.findUniqueOrThrow({
          where: { id: input.connectionId }
        })
        if (!connection.revokedAt) throw new Error('Access denied')
        const completed = await tx.connectionHistoryPurge.updateMany({
          where: {
            connectionId: connection.id,
            requestedAt: new Date(input.requestedAt),
            completedAt: null
          },
          data: { completedAt: await databaseTime(tx) }
        })
        if (completed.count === 0) {
          const prior = await tx.connectionHistoryPurge.findUniqueOrThrow({
            where: { connectionId: connection.id }
          })
          if (
            prior.requestedAt.toISOString() !== input.requestedAt ||
            !prior.completedAt
          )
            throw new Error('Access denied')
        }
        return { completed: true }
      })
    }
    if (path === '/internal/reads/activity') {
      if (!isOwner) throw new Error('Access denied')
      const input = z
        .object({
          journeyId: z.string().min(1).max(200),
          teamId: z.string().min(1).max(200),
          connections: z
            .array(
              z
                .object({
                  connectionId: z.string().min(1).max(200),
                  actorId: z.string().min(1).max(200),
                  clientId: z.string().min(1).max(200),
                  grantVersion: z.number().int().positive()
                })
                .strict()
            )
            .max(100)
        })
        .strict()
        .parse(body)
      const connectionIds: string[] = []
      for (const expected of input.connections) {
        try {
          const connection = await db.userAIAgent.findUnique({
            where: { id: expected.connectionId }
          })
          if (!connection) continue
          const gates = await captureGates(db, [
            `account:${expected.actorId}`,
            `connection:${expected.connectionId}`,
            `journey:${input.journeyId}`,
            `team:${input.teamId}`,
            `user-journey:${expected.actorId}:${input.journeyId}`,
            `user-team:${expected.actorId}:${input.teamId}`
          ])
          await identity.check({
            userId: connection.userId,
            authTime: connection.firebaseAuthTime,
            createdAt: connection.firebaseCreatedAt
          })
          const eligible = await db.$transaction(async (tx) => {
            await lockGates(tx, gates)
            await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${expected.connectionId} FOR SHARE`
            const current = await tx.userAIAgent.findUniqueOrThrow({
              where: { id: expected.connectionId }
            })
            const now = await databaseTime(tx)
            return (
              current.userId === expected.actorId &&
              current.clientId === expected.clientId &&
              current.version === expected.grantVersion &&
              current.environment === config.AUTH_ENVIRONMENT &&
              current.firebaseAuthTime === connection.firebaseAuthTime &&
              current.firebaseCreatedAt === connection.firebaseCreatedAt &&
              current.mode === 'edit' &&
              isDynamicPolicy(current) &&
              !current.revokedAt &&
              current.expiresAt > now
            )
          })
          if (eligible) connectionIds.push(expected.connectionId)
        } catch (error) {
          if (
            !(error instanceof IdentityIneligible) &&
            !(error instanceof AuthorizationChanged)
          )
            throw error
        }
      }
      return { connectionIds }
    }
    if (path === '/internal/reads/connections') {
      if (!isOwner) throw new Error('Access denied')
      const input = z
        .object({ connectionIds: z.array(z.string().min(1).max(200)).max(100) })
        .strict()
        .parse(body)
      // Renewal and retirement lock these rows too. Read expiry and history
      // generation together after the wait, so cleanup cannot use a pre-renewal
      // deadline with a post-renewal observation time.
      return db.$transaction(async (tx) => {
        for (const id of [...new Set(input.connectionIds)].sort())
          await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${id} FOR SHARE`
        const connections = await tx.userAIAgent.findMany({
          where: {
            id: { in: input.connectionIds },
            environment: config.AUTH_ENVIRONMENT
          },
          select: {
            id: true,
            userId: true,
            clientId: true,
            expiresAt: true,
            historyGeneration: true,
            revokedAt: true
          }
        })
        const [retired, purges] = await Promise.all([
          tx.retiredAccount.findMany({
            where: { userId: { in: connections.map(({ userId }) => userId) } },
            select: { userId: true }
          }),
          tx.connectionHistoryPurge.findMany({
            where: { connectionId: { in: input.connectionIds } },
            select: { connectionId: true, requestedAt: true }
          })
        ])
        const observedAt = await databaseTime(tx)
        return {
          observedAt: observedAt.toISOString(),
          connections: connections.map((connection) => ({
            ...connection,
            expiresAt: connection.expiresAt.toISOString(),
            revokedAt: connection.revokedAt?.toISOString() ?? null,
            accountRetired: retired.some(
              ({ userId }) => userId === connection.userId
            ),
            historyPurgeRequestedAt:
              purges
                .find(({ connectionId }) => connectionId === connection.id)
                ?.requestedAt.toISOString() ?? null
          }))
        }
      })
    }
    if (path === '/internal/reads/exchange') {
      if (!isMcp) throw new Error('Access denied')
      const input = z
        .object({
          token: z.string().min(1).max(4096),
          request: readRequest,
          executorId: z.string().uuid()
        })
        .strict()
        .parse(body)
      assertRequestInputSize(input.request)
      const edit =
        isContentWrite(input.request.tool) ||
        isDraftEditTool(input.request.tool)
      const scope = edit ? 'journeys:edit' : 'journeys:read'
      const token = await provider.AccessToken.find(input.token)
      if (
        !token ||
        !token.grantId ||
        !token.exp ||
        token.aud !== config.AUTH_AUDIENCE ||
        !token.scope?.split(' ').includes(scope)
      )
        throw new Error('Access denied')
      const tokenExpiry = token.exp * 1000
      const connection = await db.userAIAgent.findUniqueOrThrow({
        where: { grantId: token.grantId }
      })
      if (
        connection.userId !== token.accountId ||
        connection.clientId !== token.clientId
      )
        throw new Error('Access denied')
      assertDynamicRequest(connection, input.request)
      await db.readExecutor.upsert({
        where: { id: input.executorId },
        create: { id: input.executorId, executor: 'mcp' },
        update: {}
      })
      const gates = await captureOperationGates(db, [
        `account:${connection.userId}`,
        `connection:${connection.id}`
      ])
      const requestId = randomUUID()
      const identityStartedAt = Date.now()
      let targeting: AuthoringTargeting | undefined
      let identityOutcome = 'unavailable'
      try {
        const verified = await identity.check({
          userId: connection.userId,
          authTime: connection.firebaseAuthTime,
          createdAt: connection.firebaseCreatedAt
        })
        if (verified) {
          targeting = authoringTargeting.parse(verified)
          if (targeting.key !== connection.userId)
            throw new IdentityIneligible('Identity ineligible')
        }
        identityOutcome = targeting ? 'verified' : 'targeting_absent'
      } catch (error) {
        if (error instanceof IdentityIneligible) identityOutcome = 'ineligible'
        throw error
      } finally {
        logger.info({
          event: 'mcp_identity_lookup',
          requestId,
          timestamp: new Date().toISOString(),
          operation: input.request.tool,
          outcome: identityOutcome,
          durationMs: Date.now() - identityStartedAt
        })
      }
      return db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${connection.id} FOR SHARE`
        const current = await tx.userAIAgent.findUniqueOrThrow({
          where: { id: connection.id }
        })
        await tx.$queryRaw`SELECT id FROM "ReadExecutor" WHERE id = ${input.executorId} FOR UPDATE`
        const sender = await tx.readExecutor.findUniqueOrThrow({
          where: { id: input.executorId }
        })
        if (sender.executor !== 'mcp' || sender.fencedAt)
          throw new Error('Sender fenced')
        const now = await databaseTime(tx)
        if (
          current.userId !== token.accountId ||
          current.clientId !== token.clientId ||
          current.version !== connection.version ||
          current.revokedAt ||
          current.expiresAt <= now ||
          current.environment !== config.AUTH_ENVIRONMENT ||
          !['view', 'edit'].includes(current.mode) ||
          (edit && current.mode !== 'edit')
        )
          throw new Error('Access denied')
        assertDynamicRequest(current, input.request)
        const claims = {
          executorId: input.executorId,
          purpose: 'gateway-dynamic-read-v1',
          issuer: trust.issuer,
          audience: trust.audience,
          environment: trust.environment,
          subject: current.userId,
          clientId: current.clientId,
          connectionId: current.id,
          grantVersion: current.version,
          policy: current.policy,
          policyVersion: current.policyVersion,
          journeyIds:
            input.request.tool === 'journeys_list'
              ? []
              : [input.request.input.journeyId],
          mode: current.mode,
          scope,
          requestId,
          requestHash: fingerprint(input.request),
          consentExpiresAt: current.expiresAt.getTime(),
          consentHistoryGeneration: current.historyGeneration,
          expiresAt: Math.min(
            now.getTime() + 60000,
            current.expiresAt.getTime(),
            tokenExpiry
          )
        }
        await audit(tx, edit ? 'edit_exchange' : 'read_exchange', 'allowed', {
          userId: current.userId,
          clientId: current.clientId
        })
        return {
          credential: signEnvelope(claims, key),
          ...(targeting ? { targeting } : {})
        }
      })
    }
    if (path === '/internal/reads/fence') {
      const input = z
        .object({
          executorId: z.string().uuid(),
          executor: z.enum(['journeys', 'mcp'])
        })
        .strict()
        .parse(body)
      if (!(input.executor === 'journeys' ? isOwner : isMcp))
        throw new Error('Access denied')
      // Only the participant which has positively stopped its guarded executor
      // may report this. A fence can precede a delayed prepare or accept.
      await db.readExecutor.upsert({
        where: { id: input.executorId },
        create: { id: input.executorId, executor: input.executor },
        update: {}
      })
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "ReadExecutor" WHERE id = ${input.executorId} FOR UPDATE`
        const executor = await tx.readExecutor.findUniqueOrThrow({
          where: { id: input.executorId }
        })
        if (executor.executor !== input.executor)
          throw new Error('Access denied')
        const now = await databaseTime(tx)
        await tx.readExecutor.update({
          where: { id: executor.id },
          data: { fencedAt: executor.fencedAt ?? now }
        })
        await tx.readPermit.updateMany({
          where: { executorId: executor.id, status: 'accepted' },
          data: { status: 'settled', settledAt: now }
        })
      })
      await db.readPermit.updateMany({
        where: { executorId: input.executorId, status: 'prepared' },
        data: { status: 'cancelled', settledAt: await databaseTime(db) }
      })
      await reconcileConnectionChanges(db)
      return { fenced: true }
    }
    if (path === '/internal/reads/prepare') {
      if (!isOwner) throw new Error('Access denied')
      const input = prepareInput.parse(body)
      const { claims, connection } = await connectionFor(input.credential)
      if (input.stage === 'output' && input.executorId !== claims.executorId)
        throw new Error('Access denied')
      if (
        input.resources.some(
          (resource) =>
            claims.journeyIds.length > 0 &&
            !claims.journeyIds.includes(resource.journeyId)
        ) ||
        (input.stage === 'output' && !input.outputHash)
      )
        throw new Error('Access denied')
      const gates = await captureOperationGates(db, [
        ...(input.media ? ['media:sources'] : []),
        `account:${connection.userId}`,
        `connection:${connection.id}`,
        ...input.resources.flatMap(({ journeyId, teamId }) => [
          `journey:${journeyId}`,
          `team:${teamId}`,
          `user-journey:${connection.userId}:${journeyId}`,
          `user-team:${connection.userId}:${teamId}`
        ])
      ])
      const executor = input.stage === 'read' ? 'journeys' : 'mcp'
      await db.readExecutor.upsert({
        where: { id: input.executorId },
        create: { id: input.executorId, executor },
        update: {}
      })
      const permit = await db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${connection.id} FOR SHARE`
        const current = await tx.userAIAgent.findUniqueOrThrow({
          where: { id: connection.id }
        })
        const now = await databaseTime(tx)
        if (
          current.version !== connection.version ||
          current.revokedAt ||
          current.expiresAt <= now ||
          claims.expiresAt <= now.getTime() ||
          current.mode !== claims.mode ||
          (claims.scope === 'journeys:edit' && current.mode !== 'edit')
        )
          throw new Error('Access denied')
        for (const id of [
          ...new Set([claims.executorId, input.executorId])
        ].sort())
          await tx.$queryRaw`SELECT id FROM "ReadExecutor" WHERE id = ${id} FOR UPDATE`
        const sender = await tx.readExecutor.findUniqueOrThrow({
          where: { id: claims.executorId }
        })
        const participant = await tx.readExecutor.findUniqueOrThrow({
          where: { id: input.executorId }
        })
        if (
          sender.fencedAt ||
          sender.executor !== 'mcp' ||
          participant.fencedAt ||
          participant.executor !== executor
        )
          throw new Error('Access denied')
        return await tx.readPermit.create({
          data: {
            connectionId: connection.id,
            grantVersion: connection.version,
            requestId: claims.requestId,
            requestHash: claims.requestHash,
            stage: input.stage,
            executor: input.stage === 'read' ? 'journeys' : 'mcp',
            executorId: input.executorId,
            journeyIds: input.resources.map((resource) => resource.journeyId),
            gates,
            preparedAt: await databaseTime(tx),
            outputHash: input.outputHash
          }
        })
      })
      return { permitId: permit.id }
    }
    if (path === '/internal/reads/accept') {
      if (!isOwner) throw new Error('Access denied')
      const input = z
        .object({ credential: z.string(), permitId: z.string().uuid() })
        .strict()
        .parse(body)
      const { claims, connection } = await connectionFor(input.credential)
      const permit = await db.readPermit.findUniqueOrThrow({
        where: { id: input.permitId }
      })
      if (
        permit.connectionId !== connection.id ||
        permit.requestId !== claims.requestId ||
        permit.grantVersion !== connection.version ||
        permit.requestHash !== claims.requestHash
      )
        throw new Error('Access denied')
      await identity.check({
        userId: connection.userId,
        authTime: connection.firebaseAuthTime,
        createdAt: connection.firebaseCreatedAt
      })
      const gates = z
        .array(z.object({ id: z.string(), generation: z.number().int() }))
        .parse(permit.gates)
      assertOperationGates(gates)
      await db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${connection.id} FOR SHARE`
        for (const id of [
          ...new Set([claims.executorId, permit.executorId])
        ].sort())
          await tx.$queryRaw`SELECT id FROM "ReadExecutor" WHERE id = ${id} FOR UPDATE`
        const sender = await tx.readExecutor.findUniqueOrThrow({
          where: { id: claims.executorId }
        })
        const executor = await tx.readExecutor.findUniqueOrThrow({
          where: { id: permit.executorId }
        })
        if (
          sender.fencedAt ||
          sender.executor !== 'mcp' ||
          executor.fencedAt ||
          executor.executor !== permit.executor
        )
          throw new Error('Executor fenced')
        await tx.$queryRaw`SELECT id FROM "ReadPermit" WHERE id = ${permit.id} FOR UPDATE`
        const current = await tx.userAIAgent.findUniqueOrThrow({
          where: { id: connection.id }
        })
        const now = await databaseTime(tx)
        if (
          current.revokedAt ||
          current.version !== permit.grantVersion ||
          current.expiresAt <= now ||
          claims.expiresAt <= now.getTime() ||
          current.mode !== claims.mode ||
          (claims.scope === 'journeys:edit' && current.mode !== 'edit') ||
          !isDynamicPolicy(current)
        )
          throw new Error('Access denied')
        const accepted = await tx.readPermit.updateMany({
          where: { id: permit.id, status: 'prepared' },
          data: { status: 'accepted', acceptedAt: now }
        })
        if (accepted.count !== 1) throw new Error('Already accepted')
        await audit(
          tx,
          permit.stage === 'output'
            ? 'output_accept'
            : claims.scope === 'journeys:edit'
              ? 'edit_accept'
              : 'read_accept',
          'allowed',
          {
            userId: current.userId,
            clientId: current.clientId,
            journeyIds: permit.journeyIds
          }
        )
      })
      return { permitId: permit.id }
    }
    if (path === '/internal/reads/settle') {
      const input = z
        .object({ permitId: z.string().uuid() })
        .strict()
        .parse(body)
      const permit = await db.readPermit.findUniqueOrThrow({
        where: { id: input.permitId }
      })
      if (!(permit.executor === 'journeys' ? isOwner : isMcp))
        throw new Error('Access denied')
      await db.readPermit.updateMany({
        where: { id: permit.id, status: 'accepted' },
        data: { status: 'settled', settledAt: await databaseTime(db) }
      })
      await reconcileConnectionChanges(db)
      return { settled: true }
    }
    if (path === '/internal/reads/deny') {
      if (!isOwner) throw new Error('Access denied')
      const input = z
        .object({
          credential: z.string().optional(),
          permitId: z.string().uuid().optional()
        })
        .strict()
        .parse(body)
      const verified = input.credential
        ? await connectionFor(input.credential).catch(() => undefined)
        : undefined
      const permit = input.permitId
        ? await db.readPermit.findUnique({ where: { id: input.permitId } })
        : undefined
      if (
        permit &&
        (!verified ||
          permit.connectionId !== verified.connection.id ||
          permit.requestId !== verified.claims.requestId)
      )
        throw new Error('Access denied')
      await audit(
        db,
        permit?.stage === 'output'
          ? 'output_accept'
          : verified?.claims.scope === 'journeys:edit'
            ? 'edit_accept'
            : 'read_accept',
        'denied',
        verified
          ? {
              userId: verified.connection.userId,
              clientId: verified.connection.clientId,
              journeyIds: permit?.journeyIds ?? []
            }
          : {}
      )
      // An error response cannot establish settlement for an accepted executor.
      if (permit)
        await db.readPermit.updateMany({
          where: { id: permit.id, status: 'prepared' },
          data: { status: 'settled', settledAt: await databaseTime(db) }
        })
      return { recorded: true }
    }
    throw new Error('Access denied')
  }
}
