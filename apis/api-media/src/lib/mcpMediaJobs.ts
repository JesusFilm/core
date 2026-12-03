import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { PrismaClient as JourneysDatabase } from '@core/prisma/journeys/client'
import {
  type McpMediaJob,
  Prisma,
  type PrismaClient
} from '@core/prisma/media/client'
import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  type MediaFile,
  type MediaStart,
  fileMatchesKind,
  generationDispatchLimit,
  generationWindowMs,
  mediaFile
} from '@core/yoga/mcp/mediaJobContract'
import {
  type ReadCredential,
  fingerprint,
  postJson
} from '@core/yoga/mcp/readContract'

import { resolveJourneyUploadTeamId } from './journeysAccess/journeysAccess'
import {
  type ImageGenerationProvider,
  generatedImageMetadata
} from './mcpImageGenerationProvider'
import type { ImageUploadProvider, ProviderUpload } from './mcpImageProvider'
import { mediaExecutorIdentity, mediaExecutorStopped } from './mcpMediaExecutor'
import type { VideoUploadProvider, VideoUploadStatus } from './mcpVideoProvider'

interface JobContext {
  userId: string
  connectionId: string
  journeyId: string
  grantVersion?: number
  jobId?: string
}
interface JobConfig {
  authorityUrl: string
  authoritySecret: string
  adminOrigin: string
  uploadLimit: number
  generationPollIntervalMs?: number
  generationObservationMs?: number
}
type Action = 'admit' | 'transfer' | 'dispatch' | 'cancel' | 'release'
type Transaction = Prisma.TransactionClient
const resultLifetime = 30 * 86400000
// Allow the bounded execution (up to 65s plus lock acquisition) to start.
const backgroundFenceDelayMs = 120_000
const terminal = ['ready', 'failed', 'cancelled', 'transfer_expired']
const generationPoll = z.object({
  attempt: z.number().int().min(0).max(32),
  nextAt: z.number().int().min(0).max(8_640_000_000_000_000)
})
function directUpload(metadata: unknown): ProviderUpload | undefined {
  const result = z
    .object({
      transport: z.literal('direct-provider-v1'),
      upload: z
        .object({
          provider: z.enum(['cloudflare-images', 'mux']),
          url: z.url(),
          method: z.enum(['POST', 'PUT']),
          encoding: z.enum(['multipart/form-data', 'application/octet-stream'])
        })
        .strict()
    })
    .safeParse(metadata)
  return result.success ? result.data.upload : undefined
}
function uploadLibraryTeamId(job: McpMediaJob): string | null {
  const value = z
    .object({ libraryTeamId: z.string().nullable() })
    .safeParse(job.metadata)
  return value.success ? value.data.libraryTeamId : null
}
async function clock(tx: Transaction) {
  const rows = await tx.$queryRaw<
    Array<{ now: Date }>
  >`SELECT clock_timestamp() AS now`
  return rows[0].now
}
function denied(): never {
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}

export function createMediaJobs(
  config: JobConfig,
  media: PrismaClient,
  journeys: JourneysDatabase,
  provider: ImageUploadProvider,
  hooks: {
    afterPrepare?: (action: Action) => Promise<void>
    beforeAccept?: (action: Action) => Promise<void>
    beforeSend?: () => Promise<void>
    afterSend?: () => Promise<void>
  } = {},
  videoProvider?: VideoUploadProvider,
  generation?: ImageGenerationProvider
) {
  const authority = (action: string, body: unknown, timeoutMs?: number) =>
    postJson(
      new URL(`/internal/reads/media-jobs/${action}`, config.authorityUrl).href,
      body,
      `Bearer ${config.authoritySecret}`,
      timeoutMs
    )
  async function verifyCutover() {
    let after: string | undefined
    while (true) {
      const jobs = await media.mcpMediaJob.findMany({
        where: {
          active: true,
          kind: { in: ['image_upload', 'video_upload'] },
          ...(after ? { id: { gt: after } } : {})
        },
        select: { id: true, metadata: true },
        orderBy: { id: 'asc' },
        take: 100
      })
      if (
        jobs.some(
          (job) =>
            !job.metadata ||
            typeof job.metadata !== 'object' ||
            Array.isArray(job.metadata) ||
            job.metadata.transport !== 'direct-provider-v1'
        )
      )
        throw new Error('LEGACY_UPLOAD_CUTOVER_REQUIRED')
      if (jobs.length < 100) break
      after = jobs[jobs.length - 1].id
    }
    const writes = await media.mcpMediaExecution.count({
      where: {
        status: {
          in: [
            'staging',
            'writing',
            'staging_prepared',
            'staging_rejected',
            'video_cleanup_ready',
            'video_cleanup_failed',
            'video_cleanup_cancelled'
          ]
        }
      }
    })
    if (writes) throw new Error('LEGACY_UPLOAD_CUTOVER_REQUIRED')
  }
  async function own(jobId: string, context: JobContext) {
    const job = await media.mcpMediaJob.findUnique({ where: { id: jobId } })
    if (
      !job ||
      job.userId !== context.userId ||
      job.connectionId !== context.connectionId ||
      job.journeyId !== context.journeyId
    )
      denied()
    return job
  }
  async function settle(id: string) {
    await authority('settle', { permitId: id })
    await media.mcpMediaExecution.update({
      where: { id },
      data: { reportedAt: new Date() }
    })
  }
  /** Capture generations before rights reads. Hold the owning journey against
   * publication and the receipt against recovery during final acceptance. Each
   * stage acquires its owning locks and validates state before calling accept.
   */
  async function authorized<T>(
    context: JobContext,
    action: Action,
    operation: (
      tx: Transaction,
      stage: {
        permitId: string
        clientId: string
        grantVersion: number
        permissionHash: string
        accept: () => Promise<void>
      }
    ) => Promise<T>,
    deferred: boolean | 'output' = false
  ): Promise<T> {
    await verifyCutover()
    const resource = await journeys.journey.findUnique({
      where: { id: context.journeyId },
      select: { teamId: true }
    })
    if (!resource) denied()
    const executorId = randomUUID()
    const prepared = z
      .object({
        permitId: z.string().uuid(),
        clientId: z.string(),
        grantVersion: z.number(),
        permissionHash: z.string().regex(/^[a-f0-9]{64}$/)
      })
      .parse(
        await authority('prepare', {
          userId: context.userId,
          connectionId: context.connectionId,
          journeyId: context.journeyId,
          teamId: resource.teamId,
          executorId,
          action,
          requestHash: fingerprint([context, action, executorId])
        })
      )
    if (context.grantVersion && context.grantVersion !== prepared.grantVersion)
      denied()
    await media.mcpMediaExecution.create({
      data: {
        id: prepared.permitId,
        ...(deferred === 'output' || action === 'dispatch'
          ? { executor: await mediaExecutorIdentity() }
          : {})
      }
    })
    try {
      await hooks.afterPrepare?.(action)
      const result = await journeys.$transaction(
        async (jtx) => {
          await jtx.$queryRaw`SELECT id FROM "Journey" WHERE id = ${context.journeyId} FOR SHARE`
          const profile = await jtx.journeyProfile.findUnique({
            where: { userId: context.userId }
          })
          const journey = await jtx.journey.findFirst({
            where: {
              id: context.journeyId,
              teamId: resource.teamId,
              aiEditingEnabled: true,
              deletedAt: null,
              archivedAt: null,
              trashedAt: null,
              AND: [
                { OR: [{ template: false }, { template: null }] },
                { OR: [{ templateSite: false }, { templateSite: null }] },
                {
                  OR: [
                    {
                      userJourneys: {
                        some: {
                          userId: context.userId,
                          role: { in: ['owner', 'editor'] }
                        }
                      }
                    },
                    {
                      team: {
                        userTeams: {
                          some: {
                            userId: context.userId,
                            role: { in: ['member', 'manager'] }
                          }
                        }
                      }
                    }
                  ]
                }
              ]
            }
          })
          if (
            !profile?.acceptedTermsAt ||
            !journey ||
            !['draft', 'published'].includes(journey.status)
          ) {
            await authority('deny', { permitId: prepared.permitId })
            denied()
          }
          if (context.jobId) {
            const job = await own(context.jobId, context)
            if (job.teamId !== journey.teamId) denied()
          }
          return media.$transaction(
            async (tx) => {
              await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${prepared.permitId} FOR UPDATE`
              const receipt = await tx.mcpMediaExecution.findUniqueOrThrow({
                where: { id: prepared.permitId }
              })
              if (receipt.status !== 'prepared') denied()
              let accepted = false
              const accept = async () => {
                if (accepted) throw new Error('Permit already accepted')
                await hooks.beforeAccept?.(action)
                await authority(
                  'accept',
                  { permitId: prepared.permitId },
                  // Fresh output checks share the gateway's 15-second budget.
                  deferred === 'output' ? 15000 : undefined
                )
                accepted = true
              }
              const value = await operation(tx, {
                permitId: prepared.permitId,
                clientId: prepared.clientId,
                grantVersion: prepared.grantVersion,
                permissionHash: prepared.permissionHash,
                accept
              })
              if (!accepted) throw new Error('Permit was not accepted')
              await tx.mcpMediaExecution.update({
                where: { id: prepared.permitId },
                data: {
                  status:
                    deferred === 'output'
                      ? 'output'
                      : action === 'dispatch' || deferred
                        ? 'accepted'
                        : 'settled',
                  completedAt: await clock(tx)
                }
              })
              return value
            },
            { maxWait: 10000, timeout: 60000 }
          )
        },
        { maxWait: 10000, timeout: 65000 }
      )
      if (action !== 'dispatch' && !deferred) await settle(prepared.permitId)
      return result
    } catch (error) {
      await recoverExecution(prepared.permitId).catch(() => undefined)
      throw error
    }
  }
  async function lockJob(tx: Transaction, id: string) {
    // Serialize job writers while allowing status reads of committed progress.
    await tx.$queryRaw`SELECT id FROM "McpMediaJob" WHERE id = ${id} FOR NO KEY UPDATE`
    return tx.mcpMediaJob.findUniqueOrThrow({ where: { id } })
  }
  // Caller holds the user's capacity row. Future timestamps do not belong to
  // the current rolling window; exactly 24 hours old is no longer usage.
  async function checkGenerationUsage(tx: Transaction, userId: string) {
    const now = await clock(tx)
    const count = await tx.mcpMediaJob.count({
      where: {
        userId,
        kind: 'image_generation',
        dispatchedAt: {
          gt: new Date(now.getTime() - generationWindowMs),
          lte: now
        }
      }
    })
    if (count >= generationDispatchLimit) throw new Error('LIMIT_EXCEEDED')
    return now
  }
  async function terminalJob(tx: Transaction, job: McpMediaJob, state: string) {
    await completeJob(tx, job, state)
    return true
  }
  async function completeJob(tx: Transaction, job: McpMediaJob, state: string) {
    const now = await clock(tx)
    await tx.mcpMediaJob.update({
      where: { id: job.id },
      data: {
        state,
        ...(state === 'ready'
          ? { transferCompletedAt: job.transferCompletedAt ?? now }
          : {}),
        generationPrompt: null,
        active: false,
        completedAt: now,
        resultExpiresAt: new Date(now.getTime() + resultLifetime)
      }
    })
  }
  async function recoverExecution(
    id: string,
    mode: 'explicit' | 'background' = 'explicit'
  ) {
    const status = await media.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${id} FOR UPDATE`
      const receipt = await tx.mcpMediaExecution.findUniqueOrThrow({
        where: { id }
      })
      if (receipt.status === 'sending' && receipt.jobId) {
        const job = await lockJob(tx, receipt.jobId)
        const metadata = z
          .object({
            transport: z.literal('direct-provider-v1'),
            upload: z.never().optional()
          })
          .safeParse(job.metadata)
        if (
          job.kind === 'image_upload' &&
          job.active &&
          job.dispatchReceiptId === receipt.id &&
          job.receivedBytes === 0 &&
          !job.transferCompletedAt &&
          metadata.success &&
          job.transferDeadline <= (await clock(tx)) &&
          (await mediaExecutorStopped(receipt.executor))
        ) {
          // The stopped sender can no longer publish the capability. Expire
          // the local transfer without claiming the provider refused it.
          await completeJob(tx, job, 'transfer_expired')
          await tx.mcpMediaExecution.update({
            where: { id },
            data: { status: 'fenced', completedAt: await clock(tx) }
          })
          return 'fenced'
        }
      }
      if (
        ['prepared', 'accepted'].includes(receipt.status) ||
        (receipt.status === 'output' &&
          (await mediaExecutorStopped(receipt.executor)))
      ) {
        const now = await clock(tx)
        const lastTransition = receipt.completedAt ?? receipt.createdAt
        if (
          mode === 'background' &&
          receipt.status !== 'output' &&
          now.getTime() - lastTransition.getTime() < backgroundFenceDelayMs
        )
          return receipt.status
        await tx.mcpMediaExecution.update({
          where: { id },
          data: { status: 'fenced', completedAt: now }
        })
        if (receipt.jobId) {
          await tx.mcpMediaJob.updateMany({
            where: {
              id: receipt.jobId,
              dispatchReceiptId: receipt.id,
              state: { in: ['dispatch_pending', 'cancel_requested'] }
            },
            data: { dispatchReceiptId: null }
          })
        }
        return 'fenced'
      }
      return receipt.status
    })
    if (status === 'settled' || status === 'fenced') await settle(id)
  }
  async function admit(
    context: JobContext,
    input:
      | Omit<
          Extract<MediaStart, { kind: 'image_upload' | 'video_upload' }>,
          'journeyId'
        >
      | Omit<Extract<MediaStart, { kind: 'image_generation' }>, 'journeyId'>
  ) {
    if (input.kind === 'image_generation' && !generation) denied()
    if (input.kind === 'video_upload' && !videoProvider)
      throw new Error('VALIDATION_FAILED')
    if (
      input.kind !== 'image_generation' &&
      input.file &&
      !fileMatchesKind(mediaFile.parse(input.file), input.kind)
    )
      throw new Error('VALIDATION_FAILED')
    return authorized(
      context,
      'admit',
      async (tx, { clientId, grantVersion, permissionHash, accept }) => {
        await tx.mcpMediaUser.upsert({
          where: { userId: context.userId },
          create: { userId: context.userId },
          update: {}
        })
        await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${context.userId} FOR UPDATE`
        if (
          await tx.mcpMediaCancellation.findUnique({
            where: {
              connectionId_key: {
                connectionId: context.connectionId,
                key: input.idempotencyKey
              }
            }
          })
        )
          throw new Error('IDEMPOTENCY_KEY_REUSED')
        const prior = await tx.mcpMediaJob.findUnique({
          where: {
            connectionId_key: {
              connectionId: context.connectionId,
              key: input.idempotencyKey
            }
          }
        })
        const payloadHash = fingerprint([context.journeyId, input])
        if (prior) {
          if (prior.payloadHash !== payloadHash)
            throw new Error('IDEMPOTENCY_KEY_REUSED')
          await accept()
          return prior.id
        }
        const generating = input.kind === 'image_generation'
        if (generating) await checkGenerationUsage(tx, context.userId)
        const active = await tx.mcpMediaJob.count({
          where: {
            userId: context.userId,
            active: true,
            kind: {
              in: generating
                ? ['image_generation']
                : ['image_upload', 'video_upload']
            }
          }
        })
        if (active >= (generating ? 1 : config.uploadLimit))
          throw new Error('LIMIT_EXCEEDED')
        await accept()
        const now = await clock(tx)
        const team = await journeys.journey.findUniqueOrThrow({
          where: { id: context.journeyId },
          select: { teamId: true }
        })
        const job = await tx.mcpMediaJob.create({
          data: {
            connectionId: context.connectionId,
            userId: context.userId,
            journeyId: context.journeyId,
            clientId,
            teamId: team.teamId,
            key: input.idempotencyKey,
            payloadHash,
            kind: input.kind,
            progressionGrantVersion: grantVersion,
            progressionPermissionHash: permissionHash,
            file: input.kind !== 'image_generation' ? input.file : undefined,
            metadata:
              input.kind === 'image_generation'
                ? undefined
                : { transport: 'direct-provider-v1' },
            ...(input.kind !== 'image_generation' && input.file
              ? { state: 'dispatch_pending' }
              : {}),
            ...(input.kind === 'image_generation'
              ? {
                  generationPrompt: input.prompt,
                  state: 'dispatch_pending',
                  transferCompletedAt: now
                }
              : {}),
            providerId:
              input.kind === 'image_upload'
                ? `mcp-${randomUUID()}`
                : randomUUID(),
            admittedAt: now,
            transferDeadline: new Date(
              now.getTime() +
                (input.kind === 'video_upload' ? 3600000 : 1800000)
            )
          }
        })
        return job.id
      }
    )
  }
  function describeJob(job: McpMediaJob, now: Date) {
    const jobId = job.id
    const poll = generationPoll.safeParse(job.metadata)
    if (
      job.privatePurgedAt ||
      (job.resultExpiresAt && job.resultExpiresAt <= now)
    )
      return {
        contractVersion: '1',
        kind: 'media_job',
        jobId,
        code: 'RESULT_EXPIRED'
      }
    return {
      contractVersion: '1',
      kind: 'media_job',
      mediaKind: job.kind,
      jobId,
      state: job.state,
      transferCompletedAt: job.transferCompletedAt?.toISOString() ?? null,
      clientId: job.clientId,
      journeyId: job.journeyId,
      admittedAt: job.admittedAt.toISOString(),
      ...(job.kind !== 'image_generation'
        ? {
            providerExpiresAt: job.dispatchedAt
              ? job.transferDeadline.toISOString()
              : null,
            file: job.file
          }
        : {}),
      active: job.active,
      ...(job.state === 'ready'
        ? {
            asset:
              job.kind === 'video_upload'
                ? { source: 'mux', videoId: job.providerId }
                : { source: 'upload', jobId: job.id, id: job.providerId },
            attachment:
              'Separate current-revision journey_edit required. Successful library assets survive cancellation and content undo.'
          }
        : {}),
      ...(job.kind === 'image_generation'
        ? {
            ...(job.active && poll.success
              ? { nextObservationAt: new Date(poll.data.nextAt).toISOString() }
              : {}),
            recovery:
              job.state === 'reconciling' || job.state === 'cancel_requested'
                ? 'Poll this same job. The provider may not be able to retrieve an ambiguous generation. Keep uncertainty and capacity; ask operations to investigate the recorded job/provider identity. Never repeat generation or use a new key as recovery.'
                : 'Poll this same job. Generation never attaches automatically.',
            observationAfter: new Date(
              (job.dispatchedAt ?? job.admittedAt).getTime() +
                (config.generationObservationMs ?? 15 * 60 * 1000)
            ).toISOString(),
            escalateAfter: new Date(
              (job.dispatchedAt ?? job.admittedAt).getTime() +
                generationWindowMs
            ).toISOString(),
            operationsRequired:
              job.active &&
              !!job.dispatchedAt &&
              job.dispatchedAt.getTime() + generationWindowMs <= now.getTime()
          }
        : {
            adminLink: new URL(`/mcp/uploads/${job.id}`, config.adminOrigin)
              .href
          }),
      ...(job.active &&
      job.kind !== 'image_generation' &&
      job.state === 'provider_allocated' &&
      job.transferDeadline > now
        ? { upload: directUpload(job.metadata) }
        : {}),
      expiryIsEstimate: job.kind !== 'image_generation',
      transferControl:
        'Provider capability expiry and client cancellation follow Admin. Issued capabilities cannot be revoked by application permission changes. Do not display or log the upload URL.'
    }
  }
  async function readResult(
    context: JobContext,
    jobId: string,
    output: boolean
  ) {
    await own(jobId, context)
    return authorized(
      { ...context, jobId },
      'release',
      async (tx, { permitId, accept }) => {
        // Protect the job's identity through final output admission. A key
        // share still waits for deletion or a key change, while a worker
        // holding a non-key write lock can finish independently.
        await tx.$queryRaw`SELECT id FROM "McpMediaJob" WHERE id = ${jobId} FOR KEY SHARE`
        await accept()
        const job = await tx.mcpMediaJob.findUniqueOrThrow({
          where: { id: jobId }
        })
        return { data: describeJob(job, await clock(tx)), permitId }
      },
      output ? 'output' : false
    )
  }
  async function result(context: JobContext, jobId: string) {
    return (await readResult(context, jobId, false)).data
  }
  function resultForOutput(context: JobContext, jobId: string) {
    return readResult(context, jobId, true)
  }
  async function bind(context: JobContext, jobId: string, input: MediaFile) {
    if ((await own(jobId, context)).kind === 'image_generation') denied()
    const file = mediaFile.parse(input)
    await authorized(
      { ...context, jobId },
      'transfer',
      async (tx, { accept }) => {
        const job = await lockJob(tx, jobId)
        if (!fileMatchesKind(file, job.kind))
          throw new Error('VALIDATION_FAILED')
        if (job.file) {
          if (fingerprint(mediaFile.parse(job.file)) !== fingerprint(file))
            throw new Error('IDEMPOTENCY_KEY_REUSED')
          await accept()
          return
        }
        if (job.state !== 'waiting_for_file')
          throw new Error('VALIDATION_FAILED')
        await accept()
        await tx.mcpMediaJob.update({
          where: { id: job.id },
          data: { file, state: 'dispatch_pending' }
        })
      }
    )
  }
  async function dispatch(context: JobContext, jobId: string) {
    await own(jobId, context)
    const {
      permitId: receiptId,
      kind,
      providerId,
      prompt,
      libraryTeamId
    } = await authorized(
      { ...context, jobId },
      'dispatch',
      async (tx, { permitId, accept, grantVersion, permissionHash }) => {
        await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${context.userId} FOR UPDATE`
        const job = await lockJob(tx, jobId)
        if (job.state !== 'dispatch_pending' || job.dispatchReceiptId)
          throw new Error('VALIDATION_FAILED')
        if (
          job.progressionGrantVersion !== grantVersion ||
          job.progressionPermissionHash !== permissionHash
        )
          denied()
        const generating = job.kind === 'image_generation'
        if (generating && (!generation || !job.generationPrompt)) denied()
        if (!generating && !job.file) throw new Error('VALIDATION_FAILED')
        const libraryTeamId = generating
          ? job.teamId
          : await resolveJourneyUploadTeamId({
              journeyId: job.journeyId,
              userId: job.userId
            })
        await accept()
        if (job.kind === 'video_upload')
          await tx.muxVideo.upsert({
            where: { id: job.providerId },
            create: {
              id: job.providerId,
              userId: job.userId,
              teamId: libraryTeamId
            },
            update: {}
          })
        await tx.mcpMediaExecution.update({
          where: { id: permitId },
          data: { jobId }
        })
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            dispatchReceiptId: permitId,
            ...(!generating
              ? { metadata: { transport: 'direct-provider-v1', libraryTeamId } }
              : {})
          }
        })
        return {
          permitId,
          kind: job.kind,
          providerId: job.providerId,
          prompt: job.generationPrompt,
          libraryTeamId
        }
      }
    )
    try {
      await hooks.beforeSend?.()
      // Durable sending marker precedes the only POST. Every delayed executor
      // takes this receipt lock and checks its state again before touching HTTP.
      const sending = await media.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${receiptId} FOR UPDATE`
        const receipt = await tx.mcpMediaExecution.findUniqueOrThrow({
          where: { id: receiptId }
        })
        if (receipt.status !== 'accepted') denied()
        await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${context.userId} FOR UPDATE`
        const job = await lockJob(tx, jobId)
        if (job.dispatchReceiptId !== receiptId || !job.active) denied()
        if (job.state === 'cancel_requested') {
          await tx.mcpMediaExecution.update({
            where: { id: receiptId },
            data: { status: 'fenced', completedAt: await clock(tx) }
          })
          await tx.mcpMediaJob.update({
            where: { id: jobId },
            data: { dispatchReceiptId: null }
          })
          await terminalJob(tx, job, 'cancelled')
          return false
        }
        if (job.state !== 'dispatch_pending') denied()
        const now =
          job.kind === 'image_generation'
            ? await checkGenerationUsage(tx, context.userId)
            : await clock(tx)
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            dispatchedAt: now,
            generationPrompt: null,
            ...(job.kind !== 'image_generation'
              ? {
                  transferDeadline: new Date(
                    now.getTime() +
                      (job.kind === 'video_upload' ? 3600000 : 1800000)
                  )
                }
              : {})
          }
        })
        await tx.mcpMediaExecution.update({
          where: { id: receiptId },
          data: { status: 'sending' }
        })
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            state: kind === 'video_upload' ? 'reconciling' : 'processing'
          }
        })
        return true
      })
      if (!sending) {
        await settle(receiptId)
        return
      }
    } catch (error) {
      await recoverExecution(receiptId)
      throw error
    }
    // Only the executor that committed accepted -> sending may contact the
    // provider. Recovery observes this same identity while the request is open.
    let allocation: ProviderUpload | undefined
    let outcome: 'rejected' | 'processing' | 'ready' | 'unknown'
    try {
      if (kind === 'image_generation')
        outcome = await generation!.dispatch(providerId, prompt!) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
      else {
        const result =
          kind === 'video_upload'
            ? await videoProvider!.allocate(providerId)
            : await provider.allocate(providerId)
        if (result === 'rejected') outcome = 'rejected'
        else {
          allocation = result
          outcome = 'processing'
        }
      }
      await hooks.afterSend?.()
    } catch {
      outcome = 'unknown'
    }
    const acknowledged = await media.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${receiptId} FOR UPDATE`
      const receipt = await tx.mcpMediaExecution.findUniqueOrThrow({
        where: { id: receiptId }
      })
      const job = await lockJob(tx, jobId)
      if (
        receipt.status !== 'sending' ||
        job.dispatchReceiptId !== receiptId ||
        !job.active
      )
        return false
      // Polling or cancellation can advance the job during the send.
      if (
        (outcome === 'unknown' || outcome === 'rejected') &&
        job.state === 'processing'
      )
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: { state: 'reconciling' }
        })
      if (outcome === 'unknown') return false
      if (allocation) {
        if (kind === 'image_upload')
          await tx.cloudflareImage.upsert({
            where: { id: providerId },
            create: {
              id: providerId,
              userId: job.userId,
              teamId: libraryTeamId,
              uploaded: false,
              isAi: false
            },
            update: {}
          })
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            state:
              job.state === 'cancel_requested'
                ? 'cancel_requested'
                : 'provider_allocated',
            metadata: {
              transport: 'direct-provider-v1',
              libraryTeamId,
              upload: { ...allocation }
            }
          }
        })
      }
      await tx.mcpMediaExecution.update({
        where: { id: receiptId },
        data: {
          status: outcome === 'rejected' ? 'rejected' : 'settled',
          completedAt: await clock(tx)
        }
      })
      return outcome !== 'rejected'
    })
    if (acknowledged) await settle(receiptId)
    await reconcileJob(jobId, true)
  }
  async function reserveGenerationObservation(
    jobId: string,
    immediate: boolean
  ) {
    return media.$transaction(async (tx) => {
      const job = await lockJob(tx, jobId)
      if (!job.active) return false
      const now = await clock(tx)
      if (
        job.state === 'processing' &&
        job.dispatchedAt &&
        job.dispatchedAt.getTime() +
          (config.generationObservationMs ?? 15 * 60 * 1000) <=
          now.getTime()
      )
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: { state: 'reconciling' }
        })
      const prior = generationPoll.safeParse(job.metadata)
      if (!immediate && prior.success && prior.data.nextAt > now.getTime())
        return false
      const attempt = prior.success ? prior.data.attempt : 0
      const delay = Math.min(
        300000,
        (config.generationPollIntervalMs ?? 10000) * 2 ** Math.min(attempt, 8)
      )
      await tx.mcpMediaJob.update({
        where: { id: jobId },
        data: {
          metadata: {
            attempt: Math.min(32, attempt + 1),
            nextAt: now.getTime() + delay
          }
        }
      })
      return true
    })
  }
  async function reconcileJob(
    jobId: string,
    immediate = false,
    cancel = false
  ) {
    const known = await media.mcpMediaJob.findUniqueOrThrow({
      where: { id: jobId }
    })
    if (!known.dispatchReceiptId || !known.active) return
    if (
      known.kind !== 'image_generation' &&
      (!known.metadata ||
        typeof known.metadata !== 'object' ||
        Array.isArray(known.metadata) ||
        known.metadata.transport !== 'direct-provider-v1')
    )
      throw new Error('LEGACY_UPLOAD_CUTOVER_REQUIRED')
    const execution = await media.mcpMediaExecution.findUniqueOrThrow({
      where: { id: known.dispatchReceiptId }
    })
    if (
      known.kind === 'image_generation' &&
      execution.status !== 'rejected' &&
      !(await reserveGenerationObservation(jobId, immediate))
    )
      return
    const videoStatus: VideoUploadStatus | undefined =
      known.kind === 'video_upload' && execution.status !== 'rejected'
        ? await videoProvider
            ?.status(
              known.providerId,
              cancel || known.state === 'cancel_requested'
            )
            .catch(() => ({ state: 'unknown' as const }))
        : undefined
    const status =
      execution.status === 'rejected'
        ? 'rejected'
        : known.kind === 'video_upload'
          ? (videoStatus?.state ?? 'unknown')
          : known.kind === 'image_generation'
            ? ((await generation
                ?.status(known.providerId)
                .catch(() => 'unknown' as const)) ?? 'unknown')
            : await provider
                .status(known.providerId)
                .catch(() => 'unknown' as const)
    if (known.kind === 'image_upload' && status === 'processing') {
      if (execution.status === 'sending') {
        await media.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${execution.id} FOR UPDATE`
          const current = await tx.mcpMediaExecution.findUniqueOrThrow({
            where: { id: execution.id }
          })
          if (current.status !== 'sending') return
          await tx.mcpMediaExecution.update({
            where: { id: execution.id },
            data: { status: 'settled', completedAt: await clock(tx) }
          })
        })
        await settle(execution.id)
      }
      return
    }
    if (status === 'unknown') {
      if (
        known.kind === 'video_upload' &&
        execution.createdAt.getTime() + 6 * 3600000 <= Date.now()
      )
        await media.mcpMediaJob.updateMany({
          where: {
            id: jobId,
            active: true,
            state: { in: ['processing', 'provider_allocated'] }
          },
          data: { state: 'reconciling' }
        })
      if (known.kind === 'image_generation') {
        await media.mcpMediaJob.updateMany({
          where: {
            id: jobId,
            active: true,
            state: 'processing',
            dispatchedAt: {
              lte: new Date(
                Date.now() - (config.generationObservationMs ?? 15 * 60 * 1000)
              )
            }
          },
          data: { state: 'reconciling' }
        })
      }
      return
    }
    const settled = await media.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${known.dispatchReceiptId} FOR UPDATE`
        const receipt = await tx.mcpMediaExecution.findUniqueOrThrow({
          where: { id: known.dispatchReceiptId! }
        })
        if (!['sending', 'settled', 'rejected'].includes(receipt.status))
          return false
        const job = await lockJob(tx, jobId)
        if (!job.active) return false
        if (status === 'rejected') {
          if (receipt.status !== 'rejected') return false
          // Reconcile the persisted refusal without repeating the provider send.
          if (!(await terminalJob(tx, job, 'failed'))) return false
          await tx.mcpMediaExecution.update({
            where: { id: receipt.id },
            data: { status: 'settled', completedAt: await clock(tx) }
          })
          return true
        }
        if (status === 'allocated') {
          if (job.state !== 'cancel_requested') {
            const existing = directUpload(job.metadata)
            const recovered =
              !existing &&
              videoStatus?.state === 'allocated' &&
              job.transferDeadline > (await clock(tx))
                ? videoStatus.upload
                : undefined
            await tx.mcpMediaJob.update({
              where: { id: jobId },
              data: {
                state:
                  existing || recovered ? 'provider_allocated' : 'reconciling',
                ...(recovered
                  ? {
                      metadata: {
                        transport: 'direct-provider-v1',
                        libraryTeamId: uploadLibraryTeamId(job),
                        upload: { ...recovered }
                      }
                    }
                  : {})
              }
            })
          }
          await tx.mcpMediaExecution.update({
            where: { id: receipt.id },
            data: { status: 'settled', completedAt: await clock(tx) }
          })
          return true
        }
        if (status === 'failed' || status === 'cancelled') {
          if (!(await terminalJob(tx, job, status))) return false
          await tx.mcpMediaExecution.update({
            where: { id: receipt.id },
            data: { status: 'settled', completedAt: await clock(tx) }
          })
          return true
        }
        await tx.mcpMediaExecution.update({
          where: { id: receipt.id },
          data: { status: 'settled', completedAt: await clock(tx) }
        })
        if (status === 'processing') {
          if (job.state !== 'cancel_requested')
            await tx.mcpMediaJob.update({
              where: { id: jobId },
              data: {
                state:
                  (job.kind === 'video_upload' &&
                    execution.createdAt.getTime() + 6 * 3600000 <=
                      Date.now()) ||
                  (job.kind === 'image_generation' &&
                    job.dispatchedAt &&
                    job.dispatchedAt.getTime() +
                      (config.generationObservationMs ?? 15 * 60 * 1000) <=
                      Date.now())
                    ? 'reconciling'
                    : 'processing',
                transferCompletedAt:
                  job.transferCompletedAt ?? (await clock(tx))
              }
            })
          return true
        }
        if (videoStatus?.state === 'ready') {
          await tx.muxVideo.update({
            where: { id: job.providerId },
            data: {
              assetId: videoStatus.assetId,
              playbackId: videoStatus.playbackId,
              duration: videoStatus.duration,
              readyToStream: true
            }
          })
          await terminalJob(tx, job, 'ready')
          return true
        }
        const metadata =
          known.kind === 'image_generation'
            ? generatedImageMetadata.parse(
                typeof status === 'object' ? status.metadata : undefined
              )
            : { blurhash: null }
        await tx.cloudflareImage.upsert({
          where: { id: job.providerId },
          create: {
            id: job.providerId,
            userId: job.userId,
            teamId:
              job.kind === 'image_generation'
                ? job.teamId
                : uploadLibraryTeamId(job),
            uploaded: true,
            blurhash: metadata.blurhash,
            isAi: job.kind === 'image_generation'
          },
          update: { uploaded: true, blurhash: metadata.blurhash }
        })
        await terminalJob(tx, job, 'ready')
        return true
      },
      { timeout: 60000 }
    )
    if (settled) await settle(known.dispatchReceiptId)
  }
  async function cancel(context: JobContext, jobId: string, key: string) {
    await own(jobId, context)
    const outcome = await authorized(
      { ...context, jobId },
      'cancel',
      async (tx, { accept }) => {
        await tx.mcpMediaUser.upsert({
          where: { userId: context.userId },
          create: { userId: context.userId },
          update: {}
        })
        await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${context.userId} FOR UPDATE`
        const prior = await tx.mcpMediaCancellation.findUnique({
          where: {
            connectionId_key: { connectionId: context.connectionId, key }
          }
        })
        if (prior) {
          if (prior.jobId !== jobId) throw new Error('IDEMPOTENCY_KEY_REUSED')
          await lockJob(tx, jobId)
          await accept()
          if (!prior.outcome || prior.resultExpiresAt <= (await clock(tx)))
            return { code: 'RESULT_EXPIRED' }
          return prior.outcome
        }
        if (
          await tx.mcpMediaJob.findUnique({
            where: {
              connectionId_key: { connectionId: context.connectionId, key }
            }
          })
        )
          throw new Error('IDEMPOTENCY_KEY_REUSED')
        const job = await lockJob(tx, jobId)
        await accept()
        if (!terminal.includes(job.state) && job.dispatchReceiptId) {
          await tx.mcpMediaJob.update({
            where: { id: jobId },
            data: { state: 'cancel_requested' }
          })
        } else if (!terminal.includes(job.state))
          await terminalJob(tx, job, 'cancelled')
        const current = await tx.mcpMediaJob.findUniqueOrThrow({
          where: { id: jobId }
        })
        const now = await clock(tx)
        const outcome = { state: current.state, completedAt: now.toISOString() }
        await tx.mcpMediaCancellation.create({
          data: {
            connectionId: context.connectionId,
            key,
            jobId,
            outcome,
            completedAt: now,
            resultExpiresAt: new Date(now.getTime() + resultLifetime)
          }
        })
        return outcome
      }
    )
    return outcome
  }
  async function recover() {
    await verifyCutover()
    let after: string | undefined
    while (true) {
      const executions = await media.mcpMediaExecution.findMany({
        where: { reportedAt: null, ...(after ? { id: { gt: after } } : {}) },
        take: 100,
        orderBy: { id: 'asc' }
      })
      if (!executions.length) break
      after = executions[executions.length - 1].id
      for (const receipt of executions)
        await recoverExecution(receipt.id, 'background').catch(() => undefined)
    }
    after = undefined
    while (true) {
      const jobs: McpMediaJob[] = await media.mcpMediaJob.findMany({
        where: {
          privatePurgedAt: null,
          ...(after ? { id: { gt: after } } : {})
        },
        take: 100,
        orderBy: { id: 'asc' }
      })
      if (!jobs.length) break
      after = jobs[jobs.length - 1].id
      const lifecycle = z
        .object({
          connections: z.array(
            z.object({
              id: z.string(),
              accountRetired: z.boolean(),
              revoked: z.boolean().default(false)
            })
          )
        })
        .parse(
          await authority('lifecycle', {
            connectionIds: [...new Set(jobs.map((job) => job.connectionId))]
          })
        )
      for (const job of jobs) {
        const connection = lifecycle.connections.find(
          (connection) => connection.id === job.connectionId
        )
        const retired = connection?.accountRetired === true
        const revoked = connection?.revoked === true
        // Revocation cancels only unsent work. Uncertain writes and dispatch
        // receipts still prevent cleanup until positively reconciled or fenced.
        if (job.dispatchReceiptId)
          await reconcileJob(job.id, false, retired || revoked).catch(
            () => undefined
          )
        else if (
          job.active &&
          (retired || revoked || job.state === 'cancel_requested')
        ) {
          await media
            .$transaction(async (tx) => {
              const current = await lockJob(tx, job.id)
              if (!current.active || current.dispatchReceiptId) return
              if (!retired && !revoked && current.state !== 'cancel_requested')
                return
              return terminalJob(tx, current, 'cancelled')
            })
            .catch(() => undefined)
        }
        if (retired)
          await media.mcpMediaCancellation.updateMany({
            where: { connectionId: job.connectionId },
            data: { outcome: Prisma.DbNull }
          })
        if (retired)
          await media.mcpMediaJob.updateMany({
            where: { id: job.id, active: false },
            data: {
              file: Prisma.DbNull,
              metadata: Prisma.DbNull,
              privatePurgedAt: new Date()
            }
          })
      }
    }
    await media.mcpMediaJob.updateMany({
      where: {
        active: false,
        privatePurgedAt: null,
        resultExpiresAt: { lte: new Date() }
      },
      data: {
        file: Prisma.DbNull,
        metadata: Prisma.DbNull,
        privatePurgedAt: new Date()
      }
    })
    await media.mcpMediaCancellation.updateMany({
      where: { resultExpiresAt: { lte: new Date() } },
      data: { outcome: Prisma.DbNull }
    })
  }
  async function processQueuedGeneration() {
    // Recover only within the authorized grant and permission generations.
    // An interruption requires explicit same-job resume, even if no worker ran.
    let after: string | undefined
    while (true) {
      const jobs: McpMediaJob[] = await media.mcpMediaJob.findMany({
        where: {
          active: true,
          kind: 'image_generation',
          dispatchReceiptId: null,
          state: 'dispatch_pending',
          ...(after ? { id: { gt: after } } : {})
        },
        take: 100,
        orderBy: { id: 'asc' }
      })
      if (!jobs.length) return
      after = jobs[jobs.length - 1].id
      for (const job of jobs) {
        const context = {
          userId: job.userId,
          connectionId: job.connectionId,
          journeyId: job.journeyId
        }
        await progress(context, job).catch(() => undefined)
      }
    }
  }
  async function resume(
    context: JobContext,
    jobId: string,
    options: { deferProcessing?: boolean } = {}
  ) {
    if (!options.deferProcessing) await result(context, jobId)
    const current = await own(jobId, context)
    if (
      (['validating', 'dispatch_pending'].includes(current.state) &&
        !current.dispatchReceiptId) ||
      (options.deferProcessing &&
        current.kind === 'image_generation' &&
        current.active &&
        current.dispatchReceiptId)
    )
      await authorized(
        { ...context, jobId },
        'transfer',
        async (tx, { accept, grantVersion, permissionHash }) => {
          const job = await lockJob(tx, jobId)
          await accept()
          if (
            options.deferProcessing &&
            job.kind === 'image_generation' &&
            job.active &&
            job.dispatchReceiptId
          ) {
            const poll = generationPoll.safeParse(job.metadata)
            await tx.mcpMediaJob.update({
              where: { id: jobId },
              data: {
                metadata: {
                  attempt: poll.success ? poll.data.attempt : 0,
                  nextAt: (await clock(tx)).getTime()
                }
              }
            })
            return
          }
          if (
            !['validating', 'dispatch_pending'].includes(job.state) ||
            job.dispatchReceiptId
          )
            return
          await tx.mcpMediaJob.update({
            where: { id: jobId },
            data: {
              progressionGrantVersion: grantVersion,
              progressionPermissionHash: permissionHash
            }
          })
        }
      )
    if (!options.deferProcessing)
      await progress(context, await own(jobId, context))
  }
  async function progress(context: JobContext, job: McpMediaJob) {
    const jobId = job.id
    const current = await own(jobId, context)
    if (current.state === 'dispatch_pending' && !current.dispatchReceiptId)
      await dispatch(context, jobId)
    else if (current.dispatchReceiptId) await reconcileJob(jobId, true)
  }
  function fromClaims(claims: ReadCredential, journeyId: string): JobContext {
    if (
      !isDynamicPolicy(claims) ||
      claims.mode !== 'edit' ||
      claims.scope !== 'journeys:edit' ||
      !claims.journeyIds.includes(journeyId)
    )
      denied()
    return {
      userId: claims.subject,
      connectionId: claims.connectionId,
      journeyId,
      grantVersion: claims.grantVersion
    }
  }
  async function holdOutput(context: JobContext, jobId: string) {
    return (await resultForOutput(context, jobId)).permitId
  }
  async function closeOutput(id: string) {
    await media.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "McpMediaExecution" WHERE id = ${id} FOR UPDATE`
      await tx.mcpMediaExecution.updateMany({
        where: { id, status: 'output' },
        data: { status: 'settled', completedAt: await clock(tx) }
      })
    })
    await recoverExecution(id)
  }
  return {
    verifyCutover,
    holdOutput,
    closeOutput,
    admit,
    async start(context: JobContext, jobId: string) {
      const job = await own(jobId, context)
      if (job.kind !== 'image_generation') await progress(context, job)
    },
    result,
    resultForOutput,
    bind,
    dispatch,
    cancel,
    recover,
    processQueuedGeneration,
    recoverExecution,
    reconcileJob,
    resume,
    own,
    fromClaims
  }
}
export type MediaJobs = ReturnType<typeof createMediaJobs>
