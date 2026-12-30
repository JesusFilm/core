import {
  GraphQLError,
  Kind,
  getOperationAST,
  parse,
  valueFromASTUntyped
} from 'graphql'
import { type GraphQLParams } from 'graphql-yoga'
import { z } from 'zod'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import {
  type CloudflareImage,
  Prisma,
  mediaTransactionScope,
  prisma,
  sourceTransaction
} from '@core/prisma/media/client'
import { assertDynamicRequest } from '@core/yoga/mcp/accessPolicy'
import {
  mediaUploadKind,
  mediaUploadOperation,
  mediaUploadTransport
} from '@core/yoga/mcp/mediaUploadContract'
import {
  type ReadTrust,
  fingerprint,
  postJson,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { createImageByDirectUpload } from '../schema/cloudflare/image/service'
import type { createVideoByDirectUpload } from '../schema/mux/video/service'

import { resolveJourneyUploadTeamId } from './journeysAccess/journeysAccess'
import { mediaJourneyWhere } from './mcpMediaAccess'
import { reserveMediaAllocation } from './mcpMediaAllocation'
import {
  retainUndispatchedUpload,
  uploadReservationId,
  withUploadUserLock
} from './mcpMediaUploadEvidence'
import type { UploadExecutor } from './mcpMediaUploadExecution'

export interface McpUploadContext {
  userId: string
  connectionId: string
  journeyId: string
  teamId: string
  grantVersion: number
  input: z.infer<typeof mediaUploadTransport>['request']
  stage: 'read' | 'output'
  check: () => Promise<void>
  allocate: <T>(operation: () => Promise<T>) => Promise<T>
}

export function uploadBindingMatches(
  value: unknown,
  context: Pick<McpUploadContext, 'connectionId' | 'journeyId'>
): boolean {
  const binding = z
    .object({ connectionId: z.string(), journeyId: z.string() })
    .safeParse(value)
  return (
    binding.success &&
    binding.data.connectionId === context.connectionId &&
    binding.data.journeyId === context.journeyId
  )
}

function denied(): never {
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}

/** Federation can add __typename and rename variables. Compare the executed
 * field, arguments and scalar selection, rather than the printed document. */
export function assertUploadOperation(
  params: GraphQLParams,
  input: McpUploadContext['input']
) {
  const expected = mediaUploadOperation(input)
  const document = parse(params.query ?? '')
  const operation = getOperationAST(document, params.operationName)
  const root = operation?.selectionSet.selections.filter((selection) => {
    if (selection.kind !== Kind.FIELD || selection.name.value !== '__typename')
      return true
    if (
      selection.alias ||
      selection.arguments?.length ||
      selection.directives?.length ||
      selection.selectionSet
    )
      denied()
    return false
  })
  if (
    !operation ||
    document.definitions.length !== 1 ||
    operation.directives?.length ||
    root?.length !== 1
  )
    denied()
  const field = root[0]
  if (
    field.kind !== Kind.FIELD ||
    field.name.value !== expected.field ||
    field.alias ||
    field.directives?.length
  )
    denied()
  const expectedOperation = getOperationAST(parse(expected.query))!
  const expectedField = expectedOperation.selectionSet.selections[0]
  if (
    expectedField.kind !== Kind.FIELD ||
    operation.operation !== expectedOperation.operation
  )
    denied()
  const argumentsOf = (
    node: typeof field,
    variables: Record<string, unknown> | undefined
  ) =>
    Object.fromEntries(
      (node.arguments ?? []).map((argument) => [
        argument.name.value,
        valueFromASTUntyped(argument.value, variables)
      ])
    )
  const argumentHash = (value: Record<string, unknown>) =>
    fingerprint(
      Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    )
  if (
    argumentHash(argumentsOf(field, params.variables)) !==
    argumentHash(argumentsOf(expectedField, expected.variables))
  )
    denied()
  const allowed = new Set(
    expectedField.selectionSet?.selections.flatMap((selection) =>
      selection.kind === Kind.FIELD ? [selection.name.value] : []
    ) ?? []
  )
  // MuxVideo's federation key includes primaryLanguageId, which is always null
  // for uploaded videos. Gateway adds it while collecting entity identity.
  if (
    expected.field === 'createMuxVideoUploadByFile' ||
    expected.field === 'getMyMuxVideo'
  )
    allowed.add('primaryLanguageId')
  for (const selection of field.selectionSet?.selections ?? []) {
    if (
      selection.kind !== Kind.FIELD ||
      selection.alias ||
      selection.directives?.length ||
      selection.selectionSet ||
      selection.arguments?.length ||
      (!allowed.has(selection.name.value) &&
        selection.name.value !== '__typename')
    )
      denied()
  }
}

export function createUploadContext(
  config: ReadTrust & { authorityUrl: string; authoritySecret: string },
  journeys: JourneysDatabase,
  enabled: { imageUploads: boolean; videoUploads: boolean },
  execution: Pick<UploadExecutor, 'run'>
) {
  return async (
    request: Request,
    params: GraphQLParams
  ): Promise<McpUploadContext | undefined> => {
    const header = request.headers.get('x-mcp-media')
    if (!header) return
    if (
      header.length > 100000 ||
      request.headers.has('authorization') ||
      request.headers.get('interop-token')
    )
      denied()
    const body = mediaUploadTransport.parse(
      JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))
    )
    const claims = verifyReadCredential(body.credential, config)
    assertDynamicRequest(claims, body.request)
    if (
      claims.mode !== 'edit' ||
      claims.scope !== 'journeys:edit' ||
      claims.requestHash !== fingerprint(body.request) ||
      !('journeyId' in body.request.input)
    )
      denied()
    const journeyId = body.request.input.journeyId
    if (!claims.journeyIds.includes(journeyId)) denied()
    assertUploadOperation(params, body.request)
    const kind = mediaUploadKind(body.request)
    if (
      (kind === 'image_upload' && !enabled.imageUploads) ||
      (kind === 'video_upload' && !enabled.videoUploads)
    )
      denied()
    let teamId: string | undefined
    const check = async () => {
      // API Users owns current person eligibility, grant expiry/revocation and
      // the specific UserAIAgent connection. Never synthesize a Firebase token.
      z.object({ allowed: z.literal(true) }).parse(
        await postJson(
          new URL('/internal/reads/media-upload-check', config.authorityUrl)
            .href,
          {
            credential: body.credential,
            permitId: body.permitId,
            request: body.request
          },
          `Bearer ${config.authoritySecret}`
        )
      )
      const profile = await journeys.journeyProfile.findUnique({
        where: { userId: claims.subject }
      })
      const journey = await journeys.journey.findFirst({
        where: mediaJourneyWhere(claims.subject, journeyId),
        select: { teamId: true }
      })
      if (
        !profile?.acceptedTermsAt ||
        !journey ||
        (teamId && teamId !== journey.teamId)
      )
        denied()
      teamId = journey.teamId
    }
    await check()
    const context: McpUploadContext = {
      userId: claims.subject,
      connectionId: claims.connectionId,
      journeyId,
      teamId: teamId!,
      grantVersion: claims.grantVersion,
      input: body.request,
      stage: body.stage,
      check,
      allocate: (operation) => execution.run(context, operation)
    }
    if (
      body.request.tool === 'journey_media_status' ||
      body.request.tool === 'journey_media_report_failure'
    ) {
      const asset =
        kind === 'image_upload'
          ? await prisma.cloudflareImage.findUnique({
              where: { id: body.request.input.jobId }
            })
          : await prisma.muxVideo.findUnique({
              where: { id: body.request.input.jobId }
            })
      if (
        !asset ||
        asset.userId !== claims.subject ||
        (asset.teamId !== null && asset.teamId !== context.teamId) ||
        !uploadBindingMatches(asset.mcpUpload, context)
      )
        denied()
    }
    return context
  }
}

/** Reserve the ordinary Media record before the provider call. A concurrent or
 * lost request cannot allocate twice; an uncertain reservation stays uncertain.
 * Roll back fresh probes and retry under the source guard, keeping replay
 * independent of source contention. */
export async function reserveMcpUpload(context: McpUploadContext) {
  const request = context.input
  if (
    request.tool !== 'journey_media_start' ||
    request.input.kind === 'image_generation'
  )
    denied()
  await context.check()
  const image = request.input.kind === 'image_upload'
  const { journeyId: _journeyId, ...input } = request.input
  const binding = {
    connectionId: context.connectionId,
    journeyId: context.journeyId,
    payloadHash: fingerprint(request.input)
  }
  try {
    const sourceGuardRequired = new Error('Media source guard required')
    const reserve = async (tx: Prisma.TransactionClient, guarded = false) => {
      const reservation = await reserveMediaAllocation(
        tx,
        context,
        input,
        context.stage === 'read'
      )
      const { id, created } = reservation
      if (!created) {
        const existing = image
          ? await tx.cloudflareImage.findUnique({ where: { id } })
          : await tx.muxVideo.findUnique({ where: { id } })
        if (!existing) throw new Error('DEPENDENCY_UNAVAILABLE')
        if (
          existing.userId !== context.userId ||
          (existing.teamId !== null && existing.teamId !== context.teamId) ||
          !uploadBindingMatches(existing.mcpUpload, context)
        )
          denied()
        return { reservation, available: !!existing.uploadUrl }
      }
      if (!guarded) throw sourceGuardRequired
      const teamId = await resolveJourneyUploadTeamId({
        journeyId: context.journeyId,
        userId: context.userId
      })
      const data = { id, userId: context.userId, teamId, mcpUpload: binding }
      if (image)
        await tx.cloudflareImage.create({ data: { ...data, isAi: false } })
      else
        await tx.muxVideo.create({
          data: { ...data, name: input.file?.name }
        })
      await tx.mcpMediaExecution.create({
        data: {
          id: uploadReservationId(id),
          status: 'upload_reserved',
          staging: {
            uploadClaim: {
              connectionId: context.connectionId,
              key: input.idempotencyKey,
              userId: context.userId,
              kind: input.kind,
              resourceId: id,
              payloadHash: binding.payloadHash
            }
          }
        }
      })
      return { reservation, available: true }
    }
    const { reservation, available } = await prisma
      .$transaction((tx) => reserve(tx, !!mediaTransactionScope.getStore()))
      .catch((error: unknown) => {
        if (error !== sourceGuardRequired) throw error
        return sourceTransaction(prisma, (tx) => reserve(tx, true))
      })
    try {
      await context.check()
    } catch (error) {
      if (reservation.created)
        await retainUndispatchedUpload(prisma, {
          connectionId: context.connectionId,
          key: input.idempotencyKey,
          userId: context.userId,
          kind: input.kind,
          resourceId: reservation.id,
          payloadHash: fingerprint(request.input)
        })
      throw error
    }
    if (!available) throw new Error('DEPENDENCY_UNAVAILABLE')
    return reservation
  } catch (error) {
    if (
      error instanceof Error &&
      ['IDEMPOTENCY_KEY_REUSED', 'LIMIT_EXCEEDED'].includes(error.message)
    ) {
      await context.check()
      throw new GraphQLError(error.message, {
        extensions: { code: error.message }
      })
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new Error('DEPENDENCY_UNAVAILABLE', { cause: error })
    throw error
  }
}

async function allocateMcpUpload<T>(
  context: McpUploadContext,
  create: (id: string) => Promise<T>,
  replay: (id: string) => Promise<T>
): Promise<T> {
  await context.check()
  const reservation = await reserveMcpUpload(context)
  if (!reservation.created) {
    const result = await replay(reservation.id)
    await context.check()
    return result
  }
  const request = context.input
  if (request.tool !== 'journey_media_start') denied()
  const claim = {
    connectionId: context.connectionId,
    key: request.input.idempotencyKey,
    userId: context.userId,
    kind: request.input.kind,
    resourceId: reservation.id,
    payloadHash: fingerprint(request.input)
  }
  let dispatched = false
  try {
    const result = await context.allocate(async () => {
      const started = await prisma.mcpMediaExecution.updateMany({
        where: {
          id: uploadReservationId(reservation.id),
          status: 'upload_reserved'
        },
        data: {
          status: 'upload_dispatched',
          completedAt: new Date(),
          reportedAt: new Date()
        }
      })
      if (started.count !== 1) throw new Error('DEPENDENCY_UNAVAILABLE')
      dispatched = true
      return create(reservation.id)
    })
    await context.check()
    return result
  } catch (error) {
    if (!dispatched) await retainUndispatchedUpload(prisma, claim)
    throw error
  }
}

async function persistMcpUploadResult<T>(
  context: McpUploadContext,
  operation: (tx: Prisma.TransactionClient, write: boolean) => Promise<T>
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await sourceTransaction(prisma, (tx) => operation(tx, true))
    } catch {
      try {
        return await operation(prisma, false)
      } catch (readError) {
        if (
          readError instanceof Error &&
          readError.message === 'ACCESS_DENIED_OR_NOT_FOUND'
        )
          throw readError
        if (attempt === 1)
          throw new Error('DEPENDENCY_UNAVAILABLE', { cause: readError })
      }
    }
  }
  throw new Error('DEPENDENCY_UNAVAILABLE')
}

function uploadResultWhere(
  context: McpUploadContext,
  asset: Pick<
    CloudflareImage,
    'id' | 'userId' | 'teamId' | 'mcpUpload' | 'uploadUrl'
  > | null,
  uploadUrl: string
) {
  if (!asset) throw new Error('DEPENDENCY_UNAVAILABLE')
  if (
    asset.userId !== context.userId ||
    (asset.teamId !== null && asset.teamId !== context.teamId) ||
    !z
      .object({
        connectionId: z.literal(context.connectionId),
        journeyId: z.literal(context.journeyId),
        payloadHash: z.literal(fingerprint(context.input.input))
      })
      .safeParse(asset.mcpUpload).success
  )
    denied()
  if (asset.uploadUrl !== null && asset.uploadUrl !== uploadUrl)
    throw new Error('DEPENDENCY_UNAVAILABLE')
  return {
    id: asset.id,
    userId: asset.userId,
    teamId: asset.teamId,
    mcpUpload: { equals: asset.mcpUpload as Prisma.InputJsonValue },
    uploadUrl: asset.uploadUrl
  }
}

export async function allocateMcpImageUpload(
  context: McpUploadContext,
  query: Prisma.CloudflareImageDefaultArgs,
  create: (identity: string) => ReturnType<typeof createImageByDirectUpload>
) {
  if (
    context.input.tool !== 'journey_media_start' ||
    context.input.input.kind !== 'image_upload'
  )
    denied()
  return allocateMcpUpload(
    context,
    async (identity) => {
      const { id, uploadURL } = await create(identity)
      if (id !== identity || !uploadURL)
        throw new Error('DEPENDENCY_UNAVAILABLE')
      return persistMcpUploadResult(context, async (tx, write) => {
        const asset = await tx.cloudflareImage.findUnique({
          where: { id: identity }
        })
        const where = uploadResultWhere(context, asset, uploadURL)
        if (asset?.uploadUrl === uploadURL)
          return tx.cloudflareImage.findUniqueOrThrow({ ...query, where })
        if (!write) throw new Error('DEPENDENCY_UNAVAILABLE')
        return tx.cloudflareImage.update({
          ...query,
          where,
          data: { uploadUrl: uploadURL }
        })
      })
    },
    (id) =>
      prisma.cloudflareImage.findUniqueOrThrow({ ...query, where: { id } })
  )
}

export async function allocateMcpVideoUpload(
  context: McpUploadContext,
  query: Prisma.MuxVideoDefaultArgs,
  create: (identity: string) => ReturnType<typeof createVideoByDirectUpload>
) {
  if (
    context.input.tool !== 'journey_media_start' ||
    context.input.input.kind !== 'video_upload'
  )
    denied()
  return allocateMcpUpload(
    context,
    async (id) => {
      try {
        const { id: uploadId, uploadUrl } = await create(id)
        const retainIdentity = () =>
          withUploadUserLock(prisma, context.userId, (tx) =>
            tx.mcpMediaAllocation.updateMany({
              where: {
                resourceId: id,
                kind: 'video_upload',
                userId: context.userId,
                uploadProviderId: null
              },
              data: { uploadProviderId: uploadId }
            })
          )
        await retainIdentity().catch(() => retainIdentity())
        return await persistMcpUploadResult(context, async (tx, write) => {
          const asset = await tx.muxVideo.findUnique({ where: { id } })
          const where = {
            ...uploadResultWhere(context, asset, uploadUrl),
            AND: { uploadId: asset?.uploadId }
          }
          if (asset?.uploadId != null && asset.uploadId !== uploadId)
            throw new Error('DEPENDENCY_UNAVAILABLE')
          if (asset?.uploadUrl === uploadUrl && asset.uploadId === uploadId)
            return tx.muxVideo.findUniqueOrThrow({ ...query, where })
          if (!write) throw new Error('DEPENDENCY_UNAVAILABLE')
          return tx.muxVideo.update({
            ...query,
            where,
            data: { uploadId, uploadUrl }
          })
        })
      } catch (error) {
        throw new Error('DEPENDENCY_UNAVAILABLE', { cause: error })
      }
    },
    (id) => prisma.muxVideo.findUniqueOrThrow({ ...query, where: { id } })
  )
}
