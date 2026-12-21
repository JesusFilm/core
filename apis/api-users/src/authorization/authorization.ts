import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import pino, { type Logger } from 'pino'
import { z } from 'zod'

import { dynamicPolicy, isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import { maxTransportBytes } from '@core/yoga/mcp/readContract'

import { createConnectionCompletion } from './completion'
import type { AuthConfig } from './config'
import { ConnectionFailure, createConnectionManagement } from './connections'
import {
  type AccessMode,
  ConsentFailure as HttpFailure,
  calculateExpiry,
  consentFailure,
  createAgentGrant,
  durations,
  requestedAccessMode
} from './consent'
import type { Identity, ReadEligibility } from './identity'
import { AuditedMediaDenial } from './mediaJobs'
import { createOperations } from './operations'
import { createPermissionAuthority, retireAccount } from './permissions'
import { createProvider } from './provider'
import { createReadAuthority } from './reads'
import {
  type AuditAction,
  AuthorizationChanged,
  type Database,
  assertEnvironment,
  assertRuntimeRole,
  audit,
  captureGates,
  cleanup,
  connectionGateIds,
  databaseTime,
  digest,
  lockApprovalProfile,
  lockGates,
  requestGateSnapshots,
  transactionScope
} from './store'
import { reconcileConnectionChanges } from './withdrawal'

function offlineConsentQuery(query: string, audience: string): string {
  // URLSearchParams tolerates broken escapes. Leave malformed encodings for
  // the provider instead of repairing them while adding the consent prompt.
  try {
    decodeURIComponent(query)
  } catch {
    return query
  }
  const parameters = new URLSearchParams(query)
  const names = [...parameters.keys()]
  if (
    new Set(names).size !== names.length ||
    parameters.has('request') ||
    parameters.has('request_uri') ||
    parameters.get('response_type') !== 'code' ||
    parameters.get('resource') !== audience
  )
    return query
  const scope = parameters.get('scope') ?? ''
  // RFC 6749 scope-token syntax, also enforced by oidc-provider.
  if (
    !/^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(scope) ||
    !scope.split(' ').includes('offline_access')
  )
    return query
  const prompt = parameters.get('prompt')
  // createProvider's interaction policy makes only login and consent requestable.
  if (
    prompt !== null &&
    (!/^(?:login|consent)(?: (?:login|consent))*$/.test(prompt) ||
      prompt.split(' ').includes('consent'))
  )
    return query
  parameters.set('prompt', prompt === null ? 'consent' : `${prompt} consent`)
  return parameters.toString()
}

function securityAction(path: string): AuditAction | undefined {
  if (path === '/internal/permissions/retire-account') return 'account_retire'
  if (path.startsWith('/internal/permissions/')) return 'permission_change'
  if (path === '/internal/reads/exchange') return 'read_exchange'
  if (path.startsWith('/internal/reads/')) return 'read_accept'
  if (path === '/connections' || path === '/connections/active-edit')
    return 'connection_view'
  if (/^\/connections\/[^/]+\/name$/.test(path)) return 'connection_name'
  if (
    path === '/connection-completion' ||
    path === '/connections/completion' ||
    path === '/connections/banner-start' ||
    path === '/connections/banner-completion'
  )
    return 'connection_view'
  if (/^\/connections\/[^/]+\/members$/.test(path)) return 'connection_view'
  if (path.endsWith('/disconnect')) return 'disconnect'
  if (/\/connections\/[^/]+\/access-/.test(path)) return 'access_change'
  if (path.startsWith('/connections/')) return 'renewal'
  if (path === '/token') return 'token'
  if (path === '/token/introspection') return 'introspection'
  if (path === '/reg') return 'registration'
  if (path === '/auth' || path.startsWith('/auth/')) return 'authorization'
  if (path.startsWith('/interaction/')) return 'consent'
  return undefined
}

async function jsonBody(req: IncomingMessage, limit = 16384): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > limit) throw new HttpFailure(413)
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

const selectionSchema = z
  .object({
    csrf: z.string().min(32).max(128),
    journeyIds: z.array(z.string().min(1).max(128)).max(50),
    policy: z.literal(dynamicPolicy.policy),
    policyVersion: z.literal(dynamicPolicy.policyVersion),
    mode: z.enum(['view', 'edit']),
    duration: z.enum(durations),
    connectionId: z.string().uuid().optional(),
    expectedVersion: z.number().int().positive().optional()
  })
  .strict()
const decisionSchema = z
  .object({
    csrf: z.string().min(32).max(128),
    reviewToken: z.string().min(32).max(128).optional(),
    decision: z.enum(['approve', 'deny'])
  })
  .strict()

export interface AuthorizationDependencies {
  db: Database
  identity: Identity
  eligibility: ReadEligibility
  logger?: Logger
  internalHost?: string
}

export function createAuthorization(
  config: AuthConfig,
  dependencies: AuthorizationDependencies
) {
  const { db, identity, eligibility } = dependencies
  const logger =
    dependencies.logger ??
    pino({ name: 'users-authorization', base: undefined })
  const { provider, close: closeMetadata } = createProvider(
    config,
    db,
    identity
  )
  provider.proxy = config.AUTH_ENVIRONMENT !== 'local'
  const readAuthority = createReadAuthority(
    config,
    db,
    identity,
    provider,
    logger
  )
  const permissionAuthority = createPermissionAuthority(config, db)
  const operations = createOperations(config, db)
  const completion = createConnectionCompletion(config, db, identity, provider)
  const manageConnections = createConnectionManagement(
    config,
    db,
    identity,
    eligibility,
    provider
  )
  let running = false
  let draining = false
  let startup: Promise<void> | undefined
  let maintenance: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  let releasingMetadata: Promise<void> | undefined
  const releaseMetadata = () => (releasingMetadata ??= closeMetadata())
  const requests = new Set<Promise<unknown>>()
  const publicHost = new URL(config.AUTH_ISSUER).host

  provider.use(async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store')
    ctx.set('X-Content-Type-Options', 'nosniff')
    ctx.set('Referrer-Policy', 'no-referrer')
    ctx.set(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'"
    )
    const reject = async (status: number, error: string): Promise<void> => {
      const action = securityAction(ctx.path)
      if (action) {
        try {
          await audit(db, action, 'denied')
        } catch {
          status = 503
          error = 'unavailable'
        }
      }
      ctx.status = status
      ctx.body = { error }
    }
    if (ctx.path === '/health') {
      ctx.body = { status: 'ok' }
      return
    }
    if (ctx.path === '/ready') {
      try {
        await ready()
        ctx.body = { status: 'ready' }
      } catch {
        ctx.status = 503
        ctx.body = { status: 'unavailable' }
      }
      return
    }
    const privateRoute =
      ctx.path.startsWith('/internal/') || ctx.path === '/token/introspection'
    if (
      ctx.req.headers.host !==
      (privateRoute ? (dependencies.internalHost ?? publicHost) : publicHost)
    ) {
      await reject(400, 'invalid_host')
      return
    }
    if (!running || draining) {
      await reject(503, 'unavailable')
      return
    }
    if (ctx.path === '/internal/operations') {
      try {
        if (ctx.method !== 'POST' || ctx.get('Origin'))
          throw new HttpFailure(403)
        ctx.body = await operations(
          ctx.get('Authorization'),
          await jsonBody(ctx.req, 1024)
        )
      } catch (error) {
        await audit(db, 'operations_change', 'denied').catch(() => undefined)
        ctx.status = error instanceof AuthorizationChanged ? 409 : 403
        ctx.body = { error: 'OPERATION_DENIED' }
      }
      return
    }
    const origin = ctx.get('Origin')
    if (origin && origin !== config.AUTH_ADMIN_ORIGIN) {
      await reject(403, 'invalid_origin')
      return
    }
    if (origin) {
      ctx.set('Access-Control-Allow-Origin', config.AUTH_ADMIN_ORIGIN)
      ctx.set('Access-Control-Allow-Credentials', 'true')
      ctx.set('Vary', 'Origin')
    }
    if (ctx.method === 'OPTIONS') {
      ctx.set('Access-Control-Allow-Methods', 'GET, POST')
      ctx.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      ctx.status = origin === config.AUTH_ADMIN_ORIGIN ? 204 : 403
      return
    }
    if (ctx.path.startsWith('/internal/permissions/')) {
      try {
        if (ctx.method !== 'POST' || origin) throw new HttpFailure(403)
        ctx.body = await permissionAuthority(
          ctx.path,
          ctx.get('Authorization'),
          await jsonBody(ctx.req, 262144)
        )
      } catch {
        await audit(
          db,
          ctx.path.endsWith('/retire-account')
            ? 'account_retire'
            : 'permission_change',
          'denied'
        ).catch(() => undefined)
        ctx.status = 403
        ctx.body = { error: 'ACCESS_DENIED_OR_NOT_FOUND' }
      }
      return
    }
    if (ctx.path.startsWith('/internal/reads/')) {
      try {
        if (ctx.method !== 'POST' || origin) throw new HttpFailure(403)
        ctx.body = await readAuthority(
          ctx.path,
          ctx.get('Authorization'),
          await jsonBody(ctx.req, maxTransportBytes)
        )
      } catch (error) {
        if (!(error instanceof AuditedMediaDenial))
          await audit(
            db,
            ctx.path.endsWith('/exchange') ? 'read_exchange' : 'read_accept',
            'denied'
          ).catch(() => undefined)
        ctx.status = 403
        ctx.body = { error: 'ACCESS_DENIED_OR_NOT_FOUND' }
      }
      return
    }
    if (ctx.path === '/connection-completion') {
      try {
        if (ctx.method !== 'POST' || origin) throw new HttpFailure(403)
        z.object({})
          .strict()
          .parse(await jsonBody(ctx.req, 1024))
        ctx.body = await completion.verify(ctx.get('Authorization'))
      } catch {
        await audit(db, 'connection_view', 'denied').catch(() => undefined)
        ctx.status = 403
        ctx.body = { error: 'completion_unavailable' }
      }
      return
    }
    if (ctx.path === '/connections' || ctx.path.startsWith('/connections/')) {
      try {
        if (ctx.method !== 'POST' || origin !== config.AUTH_ADMIN_ORIGIN)
          throw new ConnectionFailure(403)
        const result = await manageConnections(
          ctx.path,
          ctx.get('Authorization'),
          ctx.cookies.get('agent_management', { signed: false }),
          await jsonBody(ctx.req)
        )
        if (result.cookie)
          ctx.cookies.set('agent_management', result.cookie, {
            signed: false,
            httpOnly: true,
            sameSite: 'strict',
            secure: config.AUTH_ENVIRONMENT !== 'local',
            path: '/connections',
            maxAge: 600000,
            overwrite: true
          })
        ctx.body = result.body
      } catch (error) {
        await audit(db, securityAction(ctx.path)!, 'denied').catch(
          () => undefined
        )
        ctx.status =
          error instanceof AuthorizationChanged
            ? 409
            : error instanceof ConnectionFailure || error instanceof HttpFailure
              ? error.status
              : error instanceof z.ZodError || error instanceof SyntaxError
                ? 400
                : 503
        ctx.body = {
          error: ctx.status === 409 ? 'review_again' : 'request_denied'
        }
      }
      return
    }
    const route =
      /^\/interaction\/([A-Za-z0-9_-]+)(?:\/(details|review|decision))?$/.exec(
        ctx.path
      )
    if (!route) {
      // Refuse large/chunked OAuth bodies before the provider's bounded parser.
      if (
        ctx.method === 'POST' &&
        (Number(ctx.get('Content-Length')) > 16384 ||
          ctx.get('Transfer-Encoding'))
      ) {
        await reject(413, 'request_too_large')
        return
      }
      // v9.15.0 exposes initial authorization via GET /auth only. Resume and
      // token requests must keep their existing provider-owned parameters.
      if (
        ctx.method === 'GET' &&
        /^\/auth\/?$/i.test(ctx.path) &&
        ctx.querystring
      )
        ctx.querystring = offlineConsentQuery(
          ctx.querystring,
          config.AUTH_AUDIENCE
        )
      await next()
      if (
        ctx.method === 'GET' &&
        (ctx.path === '/.well-known/oauth-authorization-server' ||
          ctx.path === '/.well-known/openid-configuration') &&
        ctx.status === 200 &&
        typeof ctx.body === 'object' &&
        ctx.body !== null &&
        'authorization_endpoint' in ctx.body
      ) {
        ctx.body = {
          ...ctx.body,
          authorization_endpoint: new URL(
            '/api/agent-oauth/auth',
            config.AUTH_ADMIN_ORIGIN
          ).href,
          // Basic auth is reserved for the private introspection client.
          ...('token_endpoint_auth_methods_supported' in ctx.body &&
            Array.isArray(ctx.body.token_endpoint_auth_methods_supported) && {
              token_endpoint_auth_methods_supported:
                ctx.body.token_endpoint_auth_methods_supported.filter(
                  (method: unknown) => method !== 'client_secret_basic'
                )
            })
        }
      }
      const action = securityAction(ctx.path)
      if (action) {
        try {
          const inactive =
            action === 'introspection' &&
            typeof ctx.body === 'object' &&
            ctx.body !== null &&
            'active' in ctx.body &&
            ctx.body.active === false
          const outcome =
            ctx.status < 400 &&
            ctx.state.authorizationDenied !== true &&
            !inactive
              ? 'allowed'
              : 'denied'
          await audit(db, action, outcome, {
            userId: ctx.oidc?.account?.accountId,
            clientId: ctx.oidc?.client?.clientId
          })
          const token = ctx.oidc?.entities?.AccessToken
          if (
            action === 'token' &&
            outcome === 'allowed' &&
            ctx.status === 200 &&
            token?.grantId &&
            token.aud === config.AUTH_AUDIENCE &&
            typeof ctx.body === 'object' &&
            ctx.body !== null &&
            'access_token' in ctx.body &&
            typeof ctx.body.access_token === 'string' &&
            ctx.body.access_token.length > 0
          )
            await db.userAIAgent.updateMany({
              where: {
                grantId: token.grantId,
                userId: token.accountId,
                clientId: token.clientId,
                environment: config.AUTH_ENVIRONMENT,
                revokedAt: null,
                expiresAt: { gt: await databaseTime(db) },
                credentialsPending: true
              },
              data: { credentialsPending: false }
            })
        } catch {
          ctx.status = 503
          ctx.body = { error: 'temporarily_unavailable' }
        }
      }
      return
    }
    let verifiedUser: string | undefined
    let verifiedClient: string | undefined
    try {
      const details = await provider.interactionDetails(ctx.req, ctx.res)
      if (
        details.uid !== route[1] ||
        typeof details.params.client_id !== 'string'
      )
        throw new HttpFailure(403)
      verifiedClient = details.params.client_id
      const requestedScope =
        typeof details.params.scope === 'string' ? details.params.scope : ''
      if (ctx.method === 'GET' && !route[2]) {
        ctx.redirect(
          `${config.AUTH_ADMIN_ORIGIN}/agents/connect?interaction=${encodeURIComponent(details.uid)}`
        )
        return
      }
      if (ctx.method !== 'POST' || origin !== config.AUTH_ADMIN_ORIGIN)
        throw new HttpFailure(403)
      const token = /^Bearer ([^\s]+)$/.exec(ctx.get('Authorization'))?.[1]
      if (!token) throw new HttpFailure(401)
      const evidence = await identity.authenticate(token)
      verifiedUser = evidence.userId
      // Fresh Firebase sign-in selects the account for a new transaction.
      // The durable review below binds all subsequent submissions to it.
      const client = await provider.Client.find(verifiedClient)
      if (!client) throw new HttpFailure(403)
      const existing = await db.consentReview.findUnique({
        where: { interactionId: details.uid }
      })
      if (
        existing &&
        (existing.userId !== evidence.userId ||
          existing.clientId !== verifiedClient ||
          existing.consumedAt)
      )
        throw new HttpFailure(409, 'interaction_invalid')
      if (route[2] === 'details') {
        const gates = await captureGates(db, [`account:${evidence.userId}`])
        await identity.check(evidence)
        await eligibility(token, evidence.userId, true)
        const journeys: Awaited<ReturnType<ReadEligibility>> = []
        const csrf = randomBytes(32).toString('base64url')
        await db.$transaction(async (transaction) => {
          await lockGates(transaction, gates)
          const now = await databaseTime(transaction)
          await transaction.consentReview.upsert({
            where: { interactionId: details.uid },
            create: {
              interactionId: details.uid,
              userId: evidence.userId,
              clientId: verifiedClient!,
              csrfHash: digest(csrf),
              journeyIds: [],
              validUntil: new Date(now.getTime() + 600000)
            },
            update: {
              csrfHash: digest(csrf),
              reviewHash: null,
              generation: { increment: 1 },
              validUntil: new Date(now.getTime() + 600000)
            }
          })
          await audit(transaction, 'login', 'allowed', {
            userId: evidence.userId,
            clientId: verifiedClient
          })
        })
        ctx.body = {
          clientName: client.clientName ?? client.clientId,
          clientId: client.clientId,
          redirectUri: details.params.redirect_uri,
          canRequestEdit:
            requestedAccessMode('edit', requestedScope) === 'edit',
          ...dynamicPolicy,
          journeys,
          reconnectableConnections: (
            await db.userAIAgent.findMany({
              where: {
                userId: evidence.userId,
                clientId: verifiedClient,
                environment: config.AUTH_ENVIRONMENT,
                revokedAt: null,
                expiresAt: { gt: await databaseTime(db) },
                firebaseCreatedAt: evidence.createdAt
              },
              take: 100
            })
          )
            .filter(
              (connection) =>
                isDynamicPolicy(connection) &&
                requestedAccessMode(
                  connection.mode as AccessMode,
                  requestedScope
                ) === connection.mode
            )
            .map((connection) => ({
              id: connection.id,
              version: connection.version,
              ...dynamicPolicy,
              journeyIds: connection.journeyIds,
              mode: connection.mode,
              expiresAt: connection.expiresAt.toISOString()
            })),
          csrf,
          duration: 'week'
        }
        return
      }
      const body = await jsonBody(ctx.req)
      if (
        !existing ||
        existing.csrfHash !==
          digest(z.object({ csrf: z.string() }).parse(body).csrf)
      )
        throw new HttpFailure(403)
      if (route[2] === 'review') {
        const selection = selectionSchema.parse(body)
        if (selection.journeyIds.length !== 0) throw new HttpFailure(400)
        if (
          requestedAccessMode(selection.mode, requestedScope) !== selection.mode
        )
          throw new HttpFailure(403)
        const reconnect = selection.connectionId
          ? await db.userAIAgent.findFirst({
              where: {
                id: selection.connectionId,
                userId: evidence.userId,
                clientId: verifiedClient,
                environment: config.AUTH_ENVIRONMENT,
                firebaseCreatedAt: evidence.createdAt
              }
            })
          : null
        if (
          selection.connectionId &&
          (!reconnect ||
            !isDynamicPolicy(reconnect) ||
            reconnect.revokedAt ||
            reconnect.version !== selection.expectedVersion ||
            reconnect.mode !== selection.mode ||
            reconnect.journeyIds.length !== selection.journeyIds.length ||
            !reconnect.journeyIds.every((id) =>
              selection.journeyIds.includes(id)
            ))
        )
          throw new HttpFailure(409)
        if (new Set(selection.journeyIds).size !== selection.journeyIds.length)
          throw new HttpFailure(400)
        const gates = await captureGates(db, [
          `account:${evidence.userId}`,
          ...selection.journeyIds.map((id) => `journey:${id}`),
          ...(reconnect ? connectionGateIds(reconnect) : [])
        ])
        await identity.check(evidence)
        await eligibility(token, evidence.userId, true)
        const reviewToken = randomBytes(32).toString('base64url')
        const review = await db.$transaction(async (transaction) => {
          await lockGates(transaction, gates)
          if (reconnect) {
            await transaction.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${reconnect.id} FOR SHARE`
            const current = await transaction.userAIAgent.findUniqueOrThrow({
              where: { id: reconnect.id }
            })
            if (current.version !== reconnect.version || current.revokedAt)
              throw new HttpFailure(409)
          }
          const now = await databaseTime(transaction)
          const updated = await transaction.consentReview.updateMany({
            where: {
              interactionId: details.uid,
              generation: existing.generation,
              consumedAt: null
            },
            data: {
              reviewHash: digest(reviewToken),
              ...dynamicPolicy,
              mode: selection.mode,
              duration: selection.duration,
              journeyIds: selection.journeyIds,
              approvedAt: now,
              expiresAt:
                reconnect?.expiresAt ??
                calculateExpiry(now, selection.duration),
              connectionId: reconnect?.id ?? null,
              connectionVersion: reconnect?.version ?? null,
              generation: { increment: 1 },
              validUntil: new Date(now.getTime() + 60000)
            }
          })
          if (updated.count !== 1) throw new HttpFailure(409)
          return transaction.consentReview.findUniqueOrThrow({
            where: { interactionId: details.uid }
          })
        })
        ctx.body = {
          ...dynamicPolicy,
          reviewToken,
          expiresAt: review.expiresAt!.toISOString(),
          mode: review.mode,
          journeyIds: review.journeyIds,
          duration: review.duration,
          reconnect: Boolean(reconnect)
        }
        return
      }
      if (route[2] !== 'decision') throw new HttpFailure(404)
      const decision = decisionSchema.parse(body)
      if (
        decision.decision === 'approve' &&
        (!decision.reviewToken ||
          !existing.reviewHash ||
          existing.reviewHash !== digest(decision.reviewToken))
      )
        throw new HttpFailure(403)
      if (decision.decision === 'deny') {
        const denied = await db.consentReview.updateMany({
          where: {
            interactionId: details.uid,
            consumedAt: null,
            generation: existing.generation
          },
          data: { consumedAt: await databaseTime(db) }
        })
        if (denied.count !== 1) throw new HttpFailure(409)
        await audit(db, 'consent', 'denied', {
          userId: evidence.userId,
          clientId: verifiedClient
        })
        ctx.body = {
          redirectUrl: await provider.interactionResult(
            ctx.req,
            ctx.res,
            { error: 'access_denied' },
            { mergeWithLastSubmission: false }
          )
        }
        return
      }
      const approvedMode = z.enum(['view', 'edit']).parse(existing.mode)
      if (requestedAccessMode(approvedMode, requestedScope) !== approvedMode)
        throw new HttpFailure(403)
      const gates = await captureGates(db, [
        `account:${evidence.userId}`,
        ...existing.journeyIds.map((id) => `journey:${id}`),
        ...(existing.connectionId
          ? [`connection:${existing.connectionId}`]
          : [])
      ])
      if (!isDynamicPolicy(existing) || existing.journeyIds.length)
        throw new HttpFailure(409)
      await identity.check(evidence)
      await eligibility(token, evidence.userId, true)
      const grantId = await db.$transaction(
        async (transaction) => {
          await lockGates(transaction, gates)
          if (existing.connectionId) {
            await transaction.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${existing.connectionId} FOR UPDATE`
          }
          await transaction.$queryRaw`SELECT "interactionId" FROM "ConsentReview" WHERE "interactionId" = ${details.uid} FOR UPDATE`
          const now = await databaseTime(transaction)
          const expiresAt = existing.expiresAt
          if (
            !expiresAt ||
            !existing.approvedAt ||
            expiresAt <= now ||
            existing.validUntil <= now
          )
            throw new HttpFailure(409)
          const consumed = await transaction.consentReview.updateMany({
            where: {
              interactionId: details.uid,
              consumedAt: null,
              generation: existing.generation,
              reviewHash: existing.reviewHash
            },
            data: { consumedAt: now }
          })
          if (consumed.count !== 1) throw new HttpFailure(409)
          if (existing.connectionId) {
            const connection = await transaction.userAIAgent.findUniqueOrThrow({
              where: { id: existing.connectionId }
            })
            if (
              !isDynamicPolicy(connection) ||
              connection.userId !== evidence.userId ||
              connection.clientId !== verifiedClient ||
              connection.environment !== config.AUTH_ENVIRONMENT ||
              connection.firebaseCreatedAt !== evidence.createdAt ||
              connection.version !== existing.connectionVersion ||
              connection.revokedAt ||
              connection.expiresAt <= now ||
              connection.expiresAt.getTime() !== expiresAt.getTime()
            )
              throw new HttpFailure(409)
            // Reconnect may request fewer scopes than the previous credentials.
            // Replace the grant so the callback and durable authority agree.
            const id = await transactionScope.run(transaction, () =>
              createAgentGrant(
                provider,
                config.AUTH_AUDIENCE,
                evidence.userId,
                verifiedClient!,
                approvedMode,
                requestedScope
              )
            )
            await transaction.oAuthArtifact.deleteMany({
              where: {
                OR: [
                  { grantId: connection.grantId },
                  { model: 'Grant', id: connection.grantId }
                ]
              }
            })
            await transaction.userAIAgent.update({
              where: { id: connection.id },
              data: { grantId: id, credentialsPending: true }
            })
            await audit(transaction, 'consent', 'allowed', {
              userId: evidence.userId,
              clientId: verifiedClient,
              journeyIds: connection.journeyIds
            })
            return id
          }
          const profileId = await lockApprovalProfile(
            transaction,
            evidence.userId
          )
          return transactionScope.run(transaction, async () => {
            const id = await createAgentGrant(
              provider,
              config.AUTH_AUDIENCE,
              evidence.userId,
              verifiedClient!,
              approvedMode,
              requestedScope
            )
            await transaction.userAIAgent.create({
              data: {
                grantId: id,
                profileId,
                userId: evidence.userId,
                clientId: verifiedClient!,
                environment: config.AUTH_ENVIRONMENT,
                ...dynamicPolicy,
                mode: approvedMode,
                journeyIds: existing.journeyIds,
                expiresAt,
                approvedAt: now,
                credentialsPending: true,
                firebaseAuthTime: evidence.authTime,
                firebaseCreatedAt: evidence.createdAt
              }
            })
            await audit(transaction, 'consent', 'allowed', {
              userId: evidence.userId,
              clientId: verifiedClient,
              journeyIds: existing.journeyIds
            })
            return id
          })
        },
        { timeout: 5000 }
      )
      ctx.body = {
        redirectUrl: await provider.interactionResult(
          ctx.req,
          ctx.res,
          {
            login: {
              accountId: evidence.userId,
              remember: false,
              ts: evidence.authTime
            },
            consent: { grantId }
          },
          { mergeWithLastSubmission: false }
        )
      }
    } catch (error) {
      await audit(db, 'consent', 'denied', {
        userId: verifiedUser,
        clientId: verifiedClient
      }).catch(() => undefined)
      const failure = consentFailure(
        error instanceof AuthorizationChanged
          ? new HttpFailure(409, 'retry')
          : error
      )
      ctx.status = failure.status
      ctx.body = failure.body
    }
  })

  const callback = provider.callback()

  async function ready(): Promise<void> {
    if (!running || draining) throw new Error('Unavailable')
    await assertRuntimeRole(db)
    await assertEnvironment(db, config)
  }

  function retire(userId: string) {
    if (!running || draining || requests.size >= 32)
      return Promise.reject(new Error('Unavailable'))
    const request = retireAccount(db, userId).finally(() =>
      requests.delete(request)
    )
    requests.add(request)
    return request
  }

  // Concurrent host ticks share one pass. Cross-host effects remain protected
  // by durable withdrawal locks and conditional retention deletes.
  function maintain(): Promise<void> {
    if (!running || draining) return Promise.reject(new Error('Unavailable'))
    if (maintenance) return maintenance
    maintenance = cleanup(db)
      .then(() => reconcileConnectionChanges(db))
      .then((failed) => {
        if (failed)
          logger.error({ event: 'withdrawal_reconciliation_pending', failed })
      })
      .finally(() => {
        maintenance = undefined
      })
    return maintenance
  }

  function start(): Promise<void> {
    if (draining) return Promise.reject(new Error('Authorization stopped'))
    if (startup) return startup
    startup = (async () => {
      try {
        await assertRuntimeRole(db)
        await assertEnvironment(db, config)
        await cleanup(db)
        await reconcileConnectionChanges(db)
        if (!draining) running = true
      } catch (error) {
        draining = true
        await releaseMetadata()
        throw error
      }
    })()
    return startup
  }

  function stop(signal?: AbortSignal): Promise<boolean> {
    draining = true
    if (!stopping) {
      stopping = (async () => {
        await startup?.catch(() => undefined)
        await Promise.allSettled([
          ...requests,
          ...(maintenance ? [maintenance] : [])
        ])
        await releaseMetadata()
        running = false
      })()
    }
    if (!signal) return stopping.then(() => true)
    if (signal.aborted) return Promise.resolve(false)
    return new Promise<boolean>((resolve, reject) => {
      const aborted = () => resolve(false)
      signal.addEventListener('abort', aborted, { once: true })
      void stopping!
        .then(() => resolve(true), reject)
        .finally(() => {
          signal.removeEventListener('abort', aborted)
        })
    })
  }

  function handler(req: IncomingMessage, res: ServerResponse): void {
    const healthRequest = req.url?.split('?')[0] === '/health'
    if ((!running || draining || requests.size >= 32) && !healthRequest) {
      res.writeHead(503, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      })
      res.end('{"error":"unavailable"}')
      return
    }
    res.on('finish', () =>
      logger.info({ event: 'http_complete', status: res.statusCode })
    )
    const request = requestGateSnapshots
      .run(new Map(), async () => callback(req, res))
      .catch(() => {
        if (!res.headersSent)
          res.writeHead(503, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store'
          })
        res.end('{"error":"unavailable"}')
      })
      .finally(() => requests.delete(request))
    requests.add(request)
  }

  return {
    handler,
    provider,
    start,
    maintain,
    stop,
    ready,
    retireAccount: retire
  }
}
