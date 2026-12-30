import { createHmac, randomUUID } from 'node:crypto'

import type { Plugin } from 'graphql-yoga'
import type { Logger } from 'pino'
import { z } from 'zod'

import { toAiChatSettings } from '@core/journeys/ui/aiChatSettings'
import { type Prisma, type PrismaClient } from '@core/prisma/journeys/client'
import {
  assertDynamicRead,
  assertDynamicRequest
} from '@core/yoga/mcp/accessPolicy'
import {
  type AuthoringDecision,
  type AuthoringPlan,
  verifyAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import { commandRegistry } from '@core/yoga/mcp/editContract'
import { formCommandNames } from '@core/yoga/mcp/formContract'
import { beginJourneyActivityOperation } from '@core/yoga/mcp/journeyActivity'
import {
  type MediaAvailability,
  probeMediaAvailability,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import { mediaCommandNames } from '@core/yoga/mcp/mediaContract'
import {
  MediaStatusValidationError,
  mediaJobTools,
  mediaStatusInput
} from '@core/yoga/mcp/mediaJobContract'
import { isFileUpload } from '@core/yoga/mcp/mediaUploadContract'
import {
  type ReadCredential,
  type ReadRequest,
  type ReadResult,
  type ReadTrust,
  assertRequestInputSize,
  boundedJson,
  fingerprint,
  internalSignature,
  maxTransportBytes,
  postJson,
  readFailure,
  readTransportRequest,
  readTrustSchema,
  resultContractVersion,
  safeReadError,
  sameSecret,
  serviceUrl,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'
import { structureCommandNames } from '@core/yoga/mcp/structureContract'

import { fetchLanguageDisplayName } from '../schema/campaign/gatewayClient'
import { Action, type Journey, journeyAcl } from '../schema/journey/journey.acl'

import { canSignalJourneyActivity, signalJourneyActivity } from './mcpActivity'
import {
  mediaLibraryAllowed,
  requestAuthoringDecision
} from './mcpAuthoringDecision'
import {
  discoverJourneys,
  discoveryCursor,
  dynamicJourneyWhere
} from './mcpDiscovery'
import { type JourneyEditHooks, createJourneyEditHandler } from './mcpEdits'
import {
  type DestinationRoutes,
  eligibleDestinations,
  selectedFormDestinations
} from './mcpFormDestinations'
import { type MediaClientConfig, mediaRequest } from './mcpMediaClient'
import { uploadMediaRequest } from './mcpMediaUploadClient'
import { boundedReadPage } from './mcpReadPage'
import {
  createJourneyReadCleanup,
  reconcileJourneyReads
} from './mcpReadSettlement'

export interface JourneyReadsConfig extends ReadTrust {
  internalSecret: string
  authorityUrl: string
  authoritySecret: string
  adminOrigin: string
  editsEnabled?: boolean
  media?: MediaClientConfig
  authoringUrl?: string
}

export function journeyReadsEnvironment(
  env: NodeJS.ProcessEnv,
  adminOrigin: string
): JourneyReadsConfig | undefined {
  if (!env.MCP_READS_ENABLED || env.MCP_READS_ENABLED === 'false') return
  if (env.MCP_READS_ENABLED !== 'true')
    throw new Error('Invalid read configuration')
  if (
    env.MCP_EDITS_ENABLED !== undefined &&
    !['true', 'false'].includes(env.MCP_EDITS_ENABLED)
  )
    throw new Error('Invalid edit configuration')
  const config: JourneyReadsConfig = readTrustSchema
    .extend({
      internalSecret: z.string().min(32),
      authorityUrl: serviceUrl,
      authoritySecret: z.string().min(32),
      adminOrigin: serviceUrl,
      editsEnabled: z.boolean()
    })
    .parse({
      issuer: env.MCP_READ_ISSUER,
      audience: env.MCP_READ_GATEWAY_AUDIENCE,
      environment: env.MCP_READ_ENVIRONMENT,
      publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null'),
      internalSecret: env.JOURNEYS_MCP_INTERNAL_SECRET,
      authorityUrl: env.MCP_READ_AUTHORITY_URL,
      authoritySecret: env.JOURNEYS_MCP_AUTHORITY_SECRET,
      adminOrigin,
      editsEnabled: env.MCP_EDITS_ENABLED === 'true'
    })
  if (env.MCP_MEDIA_ENABLED === 'true')
    config.media = z
      .object({ url: serviceUrl, internalSecret: z.string().min(32) })
      .parse({
        url: env.MCP_MEDIA_OWNER_URL,
        internalSecret: env.MEDIA_MCP_INTERNAL_SECRET
      })
  else if (env.MCP_MEDIA_ENABLED && env.MCP_MEDIA_ENABLED !== 'false')
    throw new Error('Invalid media configuration')
  if (env.MCP_AUTHORING_AUTHORITY_URL) {
    config.authoringUrl = serviceUrl.parse(env.MCP_AUTHORING_AUTHORITY_URL)
    if (
      new URL(config.authoringUrl).pathname !== '/internal/authoring/decision'
    )
      throw new Error('Invalid authoring authority path')
  }
  return config
}

const permitSchema = z.object({ permitId: z.string().uuid() })
const blockSelect = {
  id: true,
  typename: true,
  parentBlockId: true,
  parentOrder: true,
  label: true,
  placeholder: true,
  required: true,
  variant: true,
  color: true,
  size: true,
  startIconId: true,
  endIconId: true,
  eventLabel: true,
  endEventLabel: true,
  backgroundColor: true,
  backdropBlur: true,
  coverBlockId: true,
  fullscreen: true,
  themeMode: true,
  themeName: true,
  spacing: true,
  gap: true,
  direction: true,
  justifyContent: true,
  alignItems: true,
  xl: true,
  lg: true,
  sm: true,
  name: true,
  src: true,
  width: true,
  height: true,
  alt: true,
  blurhash: true,
  submitIconId: true,
  submitLabel: true,
  submitEnabled: true,
  nextBlockId: true,
  locked: true,
  hint: true,
  hideLabel: true,
  minRows: true,
  content: true,
  align: true,
  startAt: true,
  endAt: true,
  muted: true,
  autoplay: true,
  posterBlockId: true,
  pollOptionImageBlockId: true,
  fullsize: true,
  videoId: true,
  videoVariantLanguageId: true,
  source: true,
  title: true,
  description: true,
  image: true,
  duration: true,
  objectFit: true,
  subtitleLanguageId: true,
  showGeneratedSubtitles: true,
  triggerStart: true,
  x: true,
  y: true,
  type: true,
  focalTop: true,
  focalLeft: true,
  gridView: true,
  scale: true,
  slug: true,
  min: true,
  max: true,
  integrationId: true,
  routeId: true,
  showAssistant: true,
  expandChatByDefault: true,
  settings: true,
  action: {
    select: {
      parentBlockId: true,
      gtmEventName: true,
      blockId: true,
      url: true,
      target: true,
      email: true,
      phone: true,
      countryCode: true,
      contactAction: true,
      chatUrl: true
    }
  }
} satisfies Prisma.BlockSelect
const blockReferences = [
  'parentBlockId',
  'startIconId',
  'endIconId',
  'coverBlockId',
  'submitIconId',
  'nextBlockId',
  'posterBlockId',
  'pollOptionImageBlockId'
] as const

function cursor(value: unknown, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encoded}.${createHmac('sha256', secret).update(encoded).digest('hex')}`
}
function offsetFrom(
  token: string | undefined,
  binding: string,
  secret: string
): number {
  if (!token) return 0
  const parts = token.split('.')
  if (
    parts.length !== 2 ||
    !sameSecret(
      parts[1],
      createHmac('sha256', secret).update(parts[0]).digest('hex')
    )
  )
    throw new Error('VALIDATION_FAILED')
  const value = z
    .object({
      binding: z.string(),
      offset: z.number().int().nonnegative().max(100000)
    })
    .strict()
    .parse(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')))
  if (value.binding !== binding) throw new Error('REVISION_CONFLICT')
  return value.offset
}

export function createJourneyReadHandler(
  config: JourneyReadsConfig,
  db: PrismaClient,
  logger?: Pick<Logger, 'info'>,
  editHooks?: JourneyEditHooks
) {
  const edits = createJourneyEditHandler(config, db, editHooks)
  const cleanupReadReceipts = createJourneyReadCleanup(db, editHooks?.now)
  const authority = (action: string, body: unknown) =>
    postJson(
      new URL(`/internal/reads/${action}`, config.authorityUrl).href,
      body,
      `Bearer ${config.authoritySecret}`
    )
  const handler = async (request: Request): Promise<Response> => {
    const executorId = randomUUID()
    logger?.info({ event: 'mcp_read_executor_started', executorId })
    let finishActivity: (() => Promise<void>) | undefined
    let readPermit: string | undefined
    let verifiedCredential: string | undefined
    let pendingPermit: string | undefined
    try {
      if (
        request.method !== 'POST' ||
        request.headers.has('authorization') ||
        request.headers.has('interop-token')
      )
        throw new Error('Access denied')
      const credential = request.headers.get('x-mcp-context') ?? ''
      const claims = verifyReadCredential(credential, config)
      assertDynamicRead(claims, 'journeys_list')
      verifiedCredential = credential
      const raw = await boundedJson(
        new Response(request.body),
        maxTransportBytes
      )
      const body = readTransportRequest.parse(raw)
      assertRequestInputSize(body.request)
      assertDynamicRequest(claims, body.request)
      if (
        body.request.tool === 'journey_edit' ||
        body.request.tool === 'journey_operation_get' ||
        body.request.tool === 'journey_history' ||
        body.request.tool === 'journey_undo' ||
        body.request.tool === 'journey_redo'
      )
        return edits(
          new Request(request.url, {
            method: request.method,
            headers: request.headers,
            body: JSON.stringify(body)
          })
        )
      const dataRequest = body.request
      if (body.stage === 'authoring') throw new Error('Access denied')
      const mediaJob = (mediaJobTools as readonly string[]).includes(
        dataRequest.tool
      )
      if (
        (dataRequest.tool === 'journey_media_search' || mediaJob) &&
        !config.media
      )
        throw new Error('Access denied')
      if (
        !sameSecret(
          request.headers.get('x-mcp-signature') ?? '',
          internalSignature(
            credential,
            JSON.stringify(body),
            config.internalSecret
          )
        ) ||
        fingerprint(body.request) !== claims.requestHash
      )
        throw new Error('Access denied')
      const discovery =
        body.request.tool === 'journeys_list'
          ? await db.$transaction(
              (tx) =>
                discoverJourneys(
                  tx,
                  body.request as Extract<
                    ReadRequest,
                    { tool: 'journeys_list' }
                  >,
                  claims,
                  config.internalSecret
                ),
              { isolationLevel: 'RepeatableRead' }
            )
          : undefined
      const ids = discovery
        ? discovery.journeys.map(({ id }) => id)
        : body.request.tool !== 'journeys_list'
          ? [body.request.input.journeyId]
          : []
      if (
        body.request.tool !== 'journeys_list' &&
        ids.some((id) => !claims.journeyIds.includes(id))
      )
        throw new Error('Access denied')
      // Resolve owning teams before gate capture; never read rights before it.
      const resources = await db.journey.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: { id: true, teamId: true, languageId: true }
      })
      const { permitId } = permitSchema.parse(
        await authority('prepare', {
          credential,
          executorId: body.stage === 'read' ? executorId : claims.executorId,
          stage: body.stage,
          media: dataRequest.tool === 'journey_media_search',
          resources: resources.map(({ id, teamId }) => ({
            journeyId: id,
            teamId
          })),
          outputHash: body.stage === 'output' ? body.outputHash : undefined
        })
      )
      pendingPermit = permitId
      if (dataRequest.tool === 'journey_activity') {
        await db.mcpEditNamespace.upsert({
          where: { id: claims.connectionId },
          create: {
            id: claims.connectionId,
            actorId: claims.subject,
            clientId: claims.clientId
          },
          update: {}
        })
      }
      if (body.stage === 'read') {
        await db.mcpReadExecution.create({
          data: {
            id: permitId,
            executorId,
            requestId: claims.requestId,
            responseExpiresAt: new Date(claims.expiresAt)
          }
        })
        readPermit = permitId
      }
      if (dataRequest.tool !== 'journeys_list' && config.editsEnabled) {
        const journey = await Promise.resolve(
          db.journey.findUnique({
            where: { id: ids[0], deletedAt: null },
            include: {
              userJourneys: true,
              team: { include: { userTeams: true } }
            }
          })
        ).catch(() => null)
        if (journey && canSignalJourneyActivity(journey, claims.subject))
          finishActivity = await beginJourneyActivityOperation(
            db,
            {
              journeyId: journey.id,
              connectionId: claims.connectionId,
              actorId: claims.subject,
              clientId: claims.clientId,
              grantVersion: claims.grantVersion,
              aiEditingGeneration: journey.aiEditingGeneration
            },
            editHooks?.now
          )
      }
      const librarySearch =
        dataRequest.tool === 'journey_media_search' &&
        ['library', 'history', 'mux'].includes(dataRequest.input.source)
      let allowMediaLibrary = false
      if (librarySearch && config.authoringUrl) {
        const revision = await db.journeyRevision.findUnique({
          where: { journeyId: dataRequest.input.journeyId },
          select: { revision: true }
        })
        allowMediaLibrary = await mediaLibraryAllowed(
          config,
          credential,
          dataRequest,
          (revision?.revision ?? 0n).toString()
        )
      }
      // Capabilities are informational. Reuse the hashed read snapshot during
      // output checks so transient Media loss cannot invalidate content reads.
      // Every new read probes again; protected operations still check Media.
      const mediaAvailability =
        body.stage === 'output' && body.mediaAvailability
          ? body.mediaAvailability
          : claims.mode === 'edit' && config.editsEnabled
            ? await probeMediaAvailability(config.media, config)
            : unavailableMedia('disabled')
      if (dataRequest.tool === 'journey_media_status') {
        if (mediaAvailability.state === 'unavailable')
          throw new Error('DEPENDENCY_UNAVAILABLE')
        if (
          !mediaStatusInput(mediaAvailability).safeParse(dataRequest.input)
            .success
        )
          throw new MediaStatusValidationError(mediaAvailability)
      }
      const settledExecution =
        body.stage === 'output' && dataRequest.tool === 'journey_media_start'
          ? await db.mcpReadExecution.findUnique({
              where: { requestId: claims.requestId }
            })
          : undefined
      const settledMediaFailure =
        settledExecution?.status === 'settled' &&
        ['IDEMPOTENCY_KEY_REUSED', 'LIMIT_EXCEEDED'].includes(
          settledExecution.failureCode ?? ''
        )
      const mediaSearch =
        !settledMediaFailure &&
        (dataRequest.tool === 'journey_media_search' || mediaJob)
          ? isFileUpload(dataRequest)
            ? await uploadMediaRequest(
                config.audience,
                credential,
                permitId,
                dataRequest,
                body.stage
              )
            : await mediaRequest(
                mediaJob
                  ? {
                      ...config.media!,
                      url: new URL('/mcp/media-jobs', config.media!.url).href
                    }
                  : config.media!,
                credential,
                {
                  permitId,
                  request: dataRequest,
                  ...(mediaJob
                    ? {
                        stage: body.stage,
                        ...(body.stage === 'read' && body.observeMediaJob
                          ? { observeMediaJob: true }
                          : {})
                      }
                    : {
                        search: dataRequest.input,
                        ...(allowMediaLibrary
                          ? { mediaLibraryAllowed: true }
                          : {})
                      })
                }
              )
          : undefined
      const mediaFailure = readFailure.safeParse(mediaSearch)
      let libraryRelease:
        | { plan: AuthoringPlan; decision: AuthoringDecision }
        | undefined
      const settingsLanguage =
        dataRequest.tool === 'journey_read' &&
        dataRequest.input.view === 'settings' &&
        resources[0]
          ? {
              id: resources[0].languageId,
              name: await fetchLanguageDisplayName(resources[0].languageId)
            }
          : undefined
      const result = await db.$transaction(
        async (tx) => {
          if (readPermit) {
            await tx.$queryRaw`SELECT id FROM "McpReadExecution" WHERE id = ${readPermit} FOR UPDATE`
            const execution = await tx.mcpReadExecution.findUniqueOrThrow({
              where: { id: readPermit }
            })
            if (execution.status !== 'prepared')
              throw new Error('Access denied')
          }
          if (dataRequest.tool === 'journey_activity') {
            await tx.$queryRaw`SELECT id FROM "McpEditNamespace" WHERE id = ${claims.connectionId} FOR UPDATE`
            const namespace = await tx.mcpEditNamespace.findUniqueOrThrow({
              where: { id: claims.connectionId }
            })
            if (
              namespace.retiredAt ||
              namespace.actorId !== claims.subject ||
              namespace.clientId !== claims.clientId
            )
              throw new Error('Access denied')
          }
          const ordered = [...resources].sort((a, b) =>
            a.id < b.id ? -1 : a.id > b.id ? 1 : 0
          )
          for (const resource of ordered) {
            if (dataRequest.tool === 'journey_activity')
              await tx.$queryRaw`SELECT id FROM "Journey" WHERE id = ${resource.id} FOR NO KEY UPDATE`
            else
              await tx.$queryRaw`SELECT id FROM "Journey" WHERE id = ${resource.id} FOR SHARE`
          }
          const profile = await tx.journeyProfile.findUnique({
            where: { userId: claims.subject }
          })
          if (!profile?.acceptedTermsAt) throw new Error('Access denied')
          const journeys = await tx.journey.findMany({
            where: { ...dynamicJourneyWhere(claims.subject), id: { in: ids } },
            include: {
              userJourneys: true,
              team: { include: { userTeams: true } },
              revision: true
            },
            orderBy: { id: 'asc' }
          })
          if (discovery && body.request.tool === 'journeys_list') {
            const current = await discoverJourneys(
              tx,
              body.request,
              claims,
              config.internalSecret
            )
            if (current.binding !== discovery.binding)
              throw new Error('REVISION_CONFLICT')
          }
          const allowed = journeys.filter((journey) => {
            if (
              resources.find((resource) => resource.id === journey.id)
                ?.teamId !== journey.teamId
            )
              throw new Error('Access denied')
            return journeyAcl(Action.Read, journey, {
              id: claims.subject
            } as Parameters<typeof journeyAcl>[2])
          })
          if (discovery && allowed.length !== discovery.journeys.length)
            throw new Error('Access denied')
          if (body.request.tool !== 'journeys_list' && allowed.length !== 1)
            throw new Error('Access denied')
          if (
            dataRequest.tool === 'journey_activity' &&
            (!config.editsEnabled ||
              claims.mode !== 'edit' ||
              claims.scope !== 'journeys:edit' ||
              !allowed[0] ||
              !canSignalJourneyActivity(allowed[0], claims.subject))
          )
            throw new Error('Access denied')
          const witness =
            body.stage === 'output'
              ? await tx.mcpReadExecution.findUnique({
                  where: { requestId: claims.requestId }
                })
              : undefined
          if (
            (mediaFailure.success ||
              (witness?.status === 'settled' &&
                (witness.failureCode === 'IDEMPOTENCY_KEY_REUSED' ||
                  (dataRequest.tool === 'journey_media_start' &&
                    witness.failureCode === 'LIMIT_EXCEEDED')))) &&
            ((dataRequest.tool !== 'journey_media_start' &&
              dataRequest.tool !== 'journey_media_cancel') ||
              !config.editsEnabled ||
              !canSignalJourneyActivity(allowed[0], claims.subject))
          )
            throw new Error('Access denied')
          if (
            dataRequest.tool === 'journey_media_cancel' &&
            ((mediaFailure.success &&
              mediaFailure.data.code !== 'IDEMPOTENCY_KEY_REUSED') ||
              (witness?.status === 'settled' &&
                witness.failureCode &&
                (!mediaFailure.success ||
                  mediaFailure.data.code !== witness.failureCode)))
          )
            throw new Error('Access denied')
          let data: ReadResult
          if (dataRequest.tool === 'journey_activity') {
            await authority('accept', { credential, permitId })
            data = await signalJourneyActivity(
              tx,
              dataRequest.input,
              claims,
              allowed[0].aiEditingGeneration,
              body.stage === 'read',
              editHooks?.now
            )
          } else if (witness?.status === 'settled' && witness.failureCode) {
            data = readFailure.parse({
              contractVersion: resultContractVersion,
              kind: 'read_failure',
              code: witness.failureCode
            })
          } else if (mediaFailure.success) {
            data = mediaFailure.data
          } else {
            try {
              data =
                dataRequest.tool === 'journey_media_search' || mediaJob
                  ? {
                      contractVersion: resultContractVersion,
                      kind: 'media_sources',
                      journeyId: ids[0],
                      ...z.record(z.string(), z.unknown()).parse(mediaSearch)
                    }
                  : discovery && dataRequest.tool === 'journeys_list'
                    ? discovery.restart
                      ? readFailure.parse({
                          contractVersion: resultContractVersion,
                          kind: 'read_failure',
                          code: 'REVISION_CONFLICT'
                        })
                      : boundedResult({
                          mediaAvailability,
                          journeys: allowed.map((journey) => ({
                            id: journey.id,
                            title: journey.title,
                            status: journey.status,
                            ...editCapabilities(
                              config,
                              claims,
                              journey,
                              mediaAvailability
                            ),
                            adminLink: new URL(
                              `/journeys/${encodeURIComponent(journey.id)}`,
                              config.adminOrigin
                            ).href
                          })),
                          nextCursor: discovery.hasMore
                            ? discoveryCursor(
                                discovery.binding,
                                discovery.offset + allowed.length,
                                config.internalSecret
                              )
                            : null
                        })
                    : await snapshot(
                        tx,
                        dataRequest as Parameters<typeof snapshot>[1],
                        claims,
                        allowed,
                        config,
                        mediaAvailability,
                        editHooks?.destinationRoutes,
                        settingsLanguage
                      )
            } catch (error) {
              const failure = z
                .enum(['REVISION_CONFLICT', 'LIMIT_EXCEEDED'])
                .safeParse(error instanceof Error ? error.message : undefined)
              if (!failure.success) throw error
              data = {
                contractVersion: resultContractVersion,
                kind: 'read_failure',
                code: failure.data
              }
            }
          }
          if (body.stage === 'output') {
            if (fingerprint(data) !== body.dataHash)
              throw new Error('Access denied')
            if (librarySearch) {
              const plan: AuthoringPlan = {
                contractVersion: '1',
                environment: config.environment as AuthoringPlan['environment'],
                journeyId: dataRequest.input.journeyId,
                expectedRevision: (
                  allowed[0]?.revision?.revision ?? 0n
                ).toString(),
                planHash: fingerprint([
                  permitId,
                  body.dataHash,
                  body.outputHash
                ]),
                features: ['mediaLibrary'],
                phase: 'commit'
              }
              libraryRelease = {
                plan,
                decision: await requestAuthoringDecision(
                  config,
                  credential,
                  plan
                )
              }
            }
          }
          if (dataRequest.tool !== 'journey_activity')
            await authority('accept', { credential, permitId })
          if (readPermit)
            await tx.mcpReadExecution.update({
              where: { id: readPermit },
              data: {
                status: 'settled',
                completedAt: new Date(),
                failureCode:
                  data.kind === 'read_failure' ? String(data.code) : null
              }
            })
          return data
        },
        { isolationLevel: 'RepeatableRead', timeout: 20000 }
      )
      if (body.stage === 'output') {
        if (libraryRelease)
          verifyAuthoringDecision(
            libraryRelease.decision,
            credential,
            libraryRelease.plan,
            config.internalSecret
          )
        return Response.json(
          { permitId },
          { headers: { 'Cache-Control': 'private, no-store' } }
        )
      }
      // A successful transaction is positive evidence the bounded read settled.
      // If either response is lost, leave the durable permit unresolved.
      await reconcileJourneyReads(db, config, permitId, editHooks?.now)
      return Response.json(
        { data: result },
        { headers: { 'Cache-Control': 'private, no-store' } }
      )
    } catch (error) {
      if (readPermit)
        await reconcileJourneyReads(
          db,
          config,
          readPermit,
          editHooks?.now
        ).catch(() => undefined)
      await authority('deny', {
        credential: verifiedCredential,
        permitId: pendingPermit
      }).catch(() => undefined)
      const code = safeReadError(error)
      return Response.json(
        {
          error: code,
          ...(error instanceof MediaStatusValidationError
            ? { mediaStatusAvailability: error.mediaStatusAvailability }
            : {})
        },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      )
    } finally {
      await finishActivity?.()
    }
  }
  let reconciling = false
  let dispatchingPublicDelivery = false
  let cleaningReadReceipts = false
  return Object.assign(handler, {
    async cleanupReadReceipts() {
      if (cleaningReadReceipts) return
      cleaningReadReceipts = true
      try {
        await cleanupReadReceipts()
      } catch {
        logger?.info({ event: 'mcp_read_cleanup_failed' })
      } finally {
        cleaningReadReceipts = false
      }
    },
    async dispatchPublicDelivery() {
      if (dispatchingPublicDelivery) return
      dispatchingPublicDelivery = true
      try {
        const failed = await edits.dispatchPublicDelivery()
        if (failed)
          logger?.info({ event: 'mcp_public_delivery_pending', failed })
      } finally {
        dispatchingPublicDelivery = false
      }
    },
    async reconcile() {
      if (reconciling) return
      reconciling = true
      try {
        const sweeps = [
          {
            event: 'mcp_read_reconciliation',
            run: () =>
              reconcileJourneyReads(db, config, undefined, editHooks?.now)
          },
          { event: 'mcp_edit_reconciliation', run: () => edits.reconcile() },
          { event: 'mcp_edit_cleanup', run: () => edits.cleanup() }
        ]
        for (const sweep of sweeps) {
          try {
            const failed = await sweep.run()
            if (failed)
              logger?.info({ event: `${sweep.event}_pending`, failed })
          } catch {
            logger?.info({ event: `${sweep.event}_failed` })
          }
        }
      } finally {
        reconciling = false
      }
    }
  })
}

type ReadJourney = Journey &
  Prisma.JourneyGetPayload<{ include: { revision: true } }>
function editCapabilities(
  config: JourneyReadsConfig,
  claims: ReadCredential,
  journey: Journey,
  media: MediaAvailability
) {
  const editable =
    config.editsEnabled &&
    claims.mode === 'edit' &&
    canSignalJourneyActivity(journey, claims.subject)
  const mediaEnabled = Boolean(config.media && media.sources)
  return {
    allowedOperations: [
      'journey_read',
      ...(editable
        ? [
            'journey_activity',
            'journey_edit',
            'journey_operation_get',
            'journey_history',
            'journey_undo',
            'journey_redo',
            ...(mediaEnabled ? ['journey_media_search'] : []),
            ...(media.imageUploads ||
            media.videoUploads ||
            media.imageGeneration
              ? mediaJobTools.filter(
                  (tool) =>
                    (tool !== 'journey_media_cancel' ||
                      media.imageGeneration) &&
                    (tool !== 'journey_media_report_failure' ||
                      media.imageUploads)
                )
              : [])
          ]
        : [])
    ],
    commands: editable
      ? [
          ...Object.keys(commandRegistry),
          ...structureCommandNames,
          ...formCommandNames,
          ...(mediaEnabled ? [...mediaCommandNames, 'card_starter_apply'] : [])
        ]
      : []
  }
}

async function snapshot(
  tx: Prisma.TransactionClient,
  request: Extract<ReadRequest, { tool: 'journey_read' | 'journeys_list' }>,
  claims: ReadCredential,
  journeys: ReadJourney[],
  config: JourneyReadsConfig,
  mediaAvailability: MediaAvailability,
  destinationRoutes?: DestinationRoutes,
  settingsLanguage?: { id: string; name: string | null }
): Promise<ReadResult> {
  const link = (id: string) =>
    new URL(`/journeys/${encodeURIComponent(id)}`, config.adminOrigin).href
  if (request.tool === 'journeys_list') throw new Error('Access denied')
  const journey = journeys[0]
  if (!journey.revision) throw new Error('Access denied')
  const revision = journey.revision.revision.toString()
  if (request.input.revision && request.input.revision !== revision)
    throw new Error('REVISION_CONFLICT')
  const binding = fingerprint([
    claims.subject,
    claims.connectionId,
    claims.grantVersion,
    claims.policy,
    claims.policyVersion,
    { ...request.input, cursor: undefined, revision: undefined },
    revision
  ])
  const offset = offsetFrom(
    request.input.cursor,
    binding,
    config.internalSecret
  )
  const warnings = [
    'Preserve omitted content. Host changes and publication are unavailable.',
    'Inaccessible form destinations, source metadata and unmodeled block settings are preserved but omitted. The outline is not a lossless replacement document.'
  ]
  const base = {
    journeyId: journey.id,
    revision,
    mediaAvailability,
    status: journey.status,
    ...editCapabilities(config, claims, journey, mediaAvailability),
    adminLink: link(journey.id),
    warnings
  }
  if (request.input.view === 'form_destinations') {
    if (offset !== 0 || request.input.stepIds)
      throw new Error('VALIDATION_FAILED')
    return boundedResult({
      ...base,
      destinations: await eligibleDestinations(tx, journey, {
        userId: claims.subject,
        routes: destinationRoutes,
        // Reserve time for fresh acceptance and settlement before output's
        // five-second deadline, regardless of the integration count.
        signal: AbortSignal.timeout(2000)
      }),
      complete: true,
      nextCursor: null
    })
  }
  const ids = await tx.block.findMany({
    where: { journeyId: journey.id, deletedAt: null },
    select: { id: true, parentBlockId: true, typename: true },
    take: 100001
  })
  if (ids.length > 100000) throw new Error('LIMIT_EXCEEDED')
  const owned = new Set(ids.map(({ id }) => id))
  const byId = new Map(ids.map((block) => [block.id, block]))
  const safeReference = (id: string | null) => (id && owned.has(id) ? id : null)
  if (request.input.view === 'settings') {
    if (offset !== 0) throw new Error('VALIDATION_FAILED')
    const settings = await tx.journey.findUniqueOrThrow({
      where: { id: journey.id, deletedAt: null },
      select: {
        title: true,
        description: true,
        languageId: true,
        seoTitle: true,
        seoDescription: true,
        creatorDescription: true,
        themeMode: true,
        themeName: true,
        website: true,
        showShareButton: true,
        showLikeButton: true,
        showDislikeButton: true,
        displayTitle: true,
        showHosts: true,
        showChatButtons: true,
        showReactionButtons: true,
        showLogo: true,
        showMenu: true,
        showDisplayTitle: true,
        showAssistant: true,
        menuButtonIcon: true,
        socialNodeX: true,
        socialNodeY: true,
        host: {
          select: { title: true, location: true, src1: true, src2: true }
        },
        journeyTheme: {
          select: { headerFont: true, bodyFont: true, labelFont: true }
        },
        chatButtons: {
          select: { id: true, platform: true, link: true },
          take: 101
        }
      }
    })
    if (settings.chatButtons.length > 100) throw new Error('LIMIT_EXCEEDED')
    if (settings.languageId !== settingsLanguage?.id)
      throw new Error('REVISION_CONFLICT')
    return boundedResult({
      ...base,
      settings: {
        ...settings,
        languageName: settingsLanguage.name,
        effectiveDisplayTitle: settings.displayTitle ?? settings.seoTitle,
        primaryImageBlockId: safeReference(journey.primaryImageBlockId),
        creatorImageBlockId: safeReference(journey.creatorImageBlockId),
        logoImageBlockId: safeReference(journey.logoImageBlockId),
        menuStepBlockId: safeReference(journey.menuStepBlockId)
      },
      nextCursor: null
    })
  }
  const selected = request.input.stepIds
  if (
    selected?.some(
      (id) =>
        !ids.some((block) => block.id === id && block.typename === 'StepBlock')
    )
  )
    throw new Error('Access denied')
  const inSteps = (id: string): boolean => {
    const visited = new Set<string>()
    let current: string | null = id
    while (current && !visited.has(current)) {
      if (selected?.includes(current)) return true
      visited.add(current)
      current = byId.get(current)?.parentBlockId ?? null
    }
    return false
  }
  const page = await tx.block.findMany({
    where: {
      journeyId: journey.id,
      deletedAt: null,
      ...(request.input.view === 'outline' ? { typename: 'StepBlock' } : {}),
      ...(selected
        ? {
            id: {
              in: ids
                .filter((block) => inSteps(block.id))
                .map((block) => block.id)
            }
          }
        : {})
    },
    select: blockSelect,
    orderBy: { id: 'asc' },
    skip: offset,
    take: 101
  })
  // An explicitly removed Step can still be the destination of an unchanged
  // incoming route. Return that owned ID so a later deliberate repair can read
  // the broken relationship; foreign destination IDs remain hidden.
  const destinationIds = page.flatMap((block) =>
    [block.nextBlockId, block.action?.blockId].filter((id): id is string =>
      Boolean(id)
    )
  )
  const removedDestinations = await tx.block.findMany({
    where: {
      id: { in: destinationIds },
      journeyId: journey.id,
      typename: 'StepBlock',
      deletedAt: { not: null }
    },
    select: { id: true }
  })
  const removedStepIds = new Set(removedDestinations.map(({ id }) => id))
  const routeIds = new Set([...owned, ...removedStepIds])
  const destinations =
    request.input.view === 'outline'
      ? undefined
      : await selectedFormDestinations(tx, journey, page.slice(0, 100), {
          userId: claims.subject,
          routes: destinationRoutes
        })
  const blocks = page.slice(0, 100).map((block) => {
    for (const field of blockReferences)
      block[field] =
        field === 'nextBlockId' &&
        block[field] &&
        removedStepIds.has(block[field])
          ? block[field]
          : safeReference(block[field])
    const { integrationId, routeId, ...content } = block
    return request.input.view === 'outline'
      ? {
          id: block.id,
          typename: block.typename,
          parentOrder: block.parentOrder,
          slug: block.slug,
          nextBlockId: block.nextBlockId,
          ...(block.nextBlockId && removedStepIds.has(block.nextBlockId)
            ? { unresolvedDefaultRoute: true }
            : {}),
          x: block.x,
          y: block.y,
          locked: block.locked
        }
      : {
          ...content,
          ...destinations?.get(block.id),
          ...(block.nextBlockId && removedStepIds.has(block.nextBlockId)
            ? { unresolvedDefaultRoute: true }
            : {}),
          settings: finiteSettings(block),
          action: typedAction(block.action, routeIds, removedStepIds),
          ...(block.typename === 'CardBlock'
            ? { aiChat: toAiChatSettings(block) }
            : {})
        }
  })
  return boundedReadPage(
    { ...base, view: request.input.view },
    blocks,
    page.length > 100,
    (count) =>
      cursor({ binding, offset: offset + count }, config.internalSecret)
  )
}
function finiteSettings(
  block: Prisma.BlockGetPayload<{ select: typeof blockSelect }>
): Record<string, unknown> {
  const settings = block.settings
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    return {}
  const result: Record<string, unknown> = {}
  if (
    block.typename === 'TypographyBlock' ||
    block.typename === 'ButtonBlock'
  ) {
    const color = z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .nullable()
      .safeParse(settings.color)
    if (color.success) result.color = color.data
  }
  if (block.typename === 'ButtonBlock') {
    const alignment = z
      .enum(['left', 'center', 'right', 'justify'])
      .nullable()
      .safeParse(settings.alignment)
    if (alignment.success) result.alignment = alignment.data
  }
  return result
}
function typedAction(
  action: Prisma.BlockGetPayload<{ select: typeof blockSelect }>['action'],
  owned: Set<string>,
  removedStepIds: Set<string> = new Set()
): unknown {
  if (!action) return null
  const base = {
    parentBlockId: action.parentBlockId,
    gtmEventName: action.gtmEventName
  }
  if (action.blockId !== null)
    return {
      ...base,
      type: 'NavigateToBlockAction',
      blockId: owned.has(action.blockId) ? action.blockId : null,
      ...(removedStepIds.has(action.blockId) ? { unresolved: true } : {})
    }
  if (action.email !== null)
    return { ...base, type: 'EmailAction', email: action.email }
  if (action.phone !== null)
    return {
      ...base,
      type: 'PhoneAction',
      phone: action.phone,
      countryCode: action.countryCode,
      contactAction: action.contactAction
    }
  if (action.chatUrl !== null)
    return { ...base, type: 'ChatAction', chatUrl: action.chatUrl }
  return { ...base, type: 'LinkAction', url: action.url, target: action.target }
}
function boundedResult(value: Record<string, unknown>): ReadResult {
  const result = { contractVersion: resultContractVersion, ...value }
  if (Buffer.byteLength(JSON.stringify(result)) > 524288)
    throw new Error('LIMIT_EXCEEDED')
  return result
}

export function useJourneyMcpReads(
  handler?: ReturnType<typeof createJourneyReadHandler>
): Plugin {
  let timer: ReturnType<typeof setInterval> | undefined
  return {
    onYogaInit() {
      if (!handler) return
      const recover = () => {
        void handler.reconcile().catch(() => undefined)
        void handler.cleanupReadReceipts()
        void handler.dispatchPublicDelivery().catch(() => undefined)
      }
      recover()
      timer = setInterval(recover, 60000)
      timer.unref()
    },
    onDispose() {
      clearInterval(timer)
    },
    async onRequest(payload) {
      const { request } = payload
      if (new URL(request.url, 'http://yoga').pathname === '/mcp/reads') {
        payload.endResponse(
          handler
            ? await handler(request)
            : Response.json(
                { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
                { status: 403 }
              )
        )
        return
      }
      if (
        request.headers.has('x-mcp-context') ||
        request.headers.has('x-mcp-signature') ||
        /^(MCP|Bearer) /i.test(request.headers.get('authorization') ?? '')
      )
        payload.endResponse(
          Response.json(
            { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
            { status: 403 }
          )
        )
    }
  }
}
