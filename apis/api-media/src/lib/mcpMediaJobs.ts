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
  type JourneyActivityIdentity,
  beginJourneyActivityOperation
} from '@core/yoga/mcp/journeyActivity'
import {
  type MediaStart,
  generationDispatchLimit,
  generationWindowMs
} from '@core/yoga/mcp/mediaJobContract'
import {
  type ReadCredential,
  type ReadRequest,
  fingerprint,
  postJson,
  readFailure
} from '@core/yoga/mcp/readContract'

import {
  type ImageGenerationProvider,
  generatedImageMetadata
} from './mcpImageGenerationProvider'
import { mediaJourneyWhere } from './mcpMediaAccess'
import { reserveMediaAllocation } from './mcpMediaAllocation'
import { mediaExecutorIdentity, mediaExecutorStopped } from './mcpMediaExecutor'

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
  generationPollIntervalMs?: number
  generationObservationMs?: number
}
type Action = 'admit' | 'transfer' | 'dispatch' | 'cancel' | 'release'
type Transaction = Prisma.TransactionClient
type GenerationActivityState = 'processing' | 'uncertain' | 'finished'
type GenerationReceiptRequest = Extract<
  ReadRequest,
  { tool: 'journey_media_start' | 'journey_media_cancel' }
>
const resultLifetime = 30 * 86400000
// Allow the bounded execution (up to 65s plus lock acquisition) to start.
const backgroundFenceDelayMs = 120_000
const terminal = ['ready', 'failed', 'cancelled', 'transfer_expired']
const generationPoll = z.object({
  attempt: z.number().int().min(0).max(32),
  nextAt: z.number().int().min(0).max(8_640_000_000_000_000)
})
async function clock(tx: Transaction) {
  const rows = await tx.$queryRaw<
    Array<{ now: Date }>
  >`SELECT clock_timestamp() AS now`
  return rows[0].now
}
function denied(): never {
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}
function generationActivityState(status: unknown): GenerationActivityState {
  if (status === 'processing') return 'processing'
  if (status === 'unknown') return 'uncertain'
  return 'finished'
}

export function createMediaJobs(
  config: JobConfig,
  media: PrismaClient,
  journeys: JourneysDatabase,
  hooks: {
    afterPrepare?: (action: Action) => Promise<void>
    beforeAccept?: (action: Action) => Promise<void>
    beforeSend?: () => Promise<void>
    afterSend?: () => Promise<void>
  } = {},
  generation?: ImageGenerationProvider
) {
  const authority = (action: string, body: unknown, timeoutMs?: number) =>
    postJson(
      new URL(`/internal/reads/media-jobs/${action}`, config.authorityUrl).href,
      body,
      `Bearer ${config.authoritySecret}`,
      timeoutMs
    )
  async function beginActivity(
    context: JobContext,
    clientId: string,
    grantVersion: number,
    dispatchJobId?: string
  ) {
    const journey = await journeys.journey
      .findFirst({
        where: mediaJourneyWhere(context.userId, context.journeyId)
      })
      .catch(() => null)
    if (!journey) return async () => undefined
    const identity = {
      journeyId: context.journeyId,
      actorId: context.userId,
      connectionId: context.connectionId,
      clientId,
      grantVersion,
      aiEditingGeneration: journey.aiEditingGeneration
    }
    if (dispatchJobId)
      return beginGenerationOperationActivity(
        dispatchJobId,
        identity,
        'dispatch'
      )
    return beginJourneyActivityOperation(journeys, identity)
  }
  async function beginGenerationPollActivity(job: McpMediaJob) {
    const identity = await journeys.mcpJourneyActivityOperation
      .findUnique({ where: { id: 'media-generation:' + job.id } })
      .catch(() => null)
    if (!identity) return async () => undefined
    return beginGenerationOperationActivity(job.id, identity, 'poll')
  }
  async function beginGenerationOperationActivity(
    jobId: string,
    identity: JourneyActivityIdentity,
    kind: 'dispatch' | 'poll'
  ) {
    const id = `media-generation-${kind}:${jobId}:${randomUUID()}`
    const data = {
      id,
      journeyId: identity.journeyId,
      actorId: identity.actorId,
      connectionId: identity.connectionId,
      clientId: identity.clientId,
      grantVersion: identity.grantVersion,
      aiEditingGeneration: identity.aiEditingGeneration
    }
    const clearActivity = () =>
      journeys.mcpJourneyActivityOperation
        .deleteMany({ where: { id } })
        .catch(() => undefined)
    async function writeActivity(initialize = false) {
      let transactionFailed = false
      return media
        .$transaction(async (tx) => {
          const current = await lockJob(tx, jobId)
          if (!current.active || current.state === 'cancel_requested')
            return false
          const expiresAt = new Date(Date.now() + 90_000)
          if (initialize) {
            await journeys.mcpJourneyActivityOperation.create({
              data: { ...data, expiresAt }
            })
            if (transactionFailed) {
              await clearActivity()
              return false
            }
            return true
          }
          const result = await journeys.mcpJourneyActivityOperation.updateMany({
            where: { id },
            data: { expiresAt }
          })
          return result.count > 0
        })
        .catch(async () => {
          if (!initialize) return null
          transactionFailed = true
          await clearActivity()
          return false
        })
    }
    if ((await writeActivity(true)) !== true) return async () => undefined
    let stopped = false
    let renewal: Promise<unknown> = Promise.resolve()
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(() => {
        renewal = writeActivity().then((active) => {
          if (active !== false && !stopped) schedule()
        })
      }, 30_000)
      timer.unref?.()
    }
    schedule()
    return async () => {
      stopped = true
      clearTimeout(timer)
      await renewal
      await clearActivity()
    }
  }
  async function generationActivity(
    job: McpMediaJob,
    state: GenerationActivityState,
    initialize = false
  ) {
    await media
      .$transaction(async (tx) => {
        const current = await lockJob(tx, job.id)
        await updateGenerationActivity(current, state, initialize)
      })
      .catch(() => undefined)
  }
  async function updateGenerationActivity(
    job: McpMediaJob,
    state: GenerationActivityState,
    initialize = false
  ) {
    const id = 'media-generation:' + job.id
    if (
      state === 'finished' ||
      !job.active ||
      job.state === 'cancel_requested'
    ) {
      await journeys.mcpJourneyActivityOperation.deleteMany({
        where: {
          OR: [
            { id },
            { id: { startsWith: `media-generation-dispatch:${job.id}:` } },
            { id: { startsWith: `media-generation-poll:${job.id}:` } }
          ]
        }
      })
      return
    }
    const expiresAt = new Date(
      Date.now() + (state === 'processing' ? 360_000 : 0)
    )
    if (!initialize) {
      await journeys.mcpJourneyActivityOperation.updateMany({
        where: { id },
        data: { expiresAt }
      })
      return
    }
    const journey = await journeys.journey.findFirst({
      where: mediaJourneyWhere(job.userId, job.journeyId)
    })
    if (!journey || job.progressionGrantVersion === null) return
    const data = {
      id,
      journeyId: job.journeyId,
      connectionId: job.connectionId,
      actorId: job.userId,
      clientId: job.clientId,
      grantVersion: job.progressionGrantVersion,
      aiEditingGeneration: journey.aiEditingGeneration,
      expiresAt
    }
    await journeys.mcpJourneyActivityOperation.upsert({
      where: { id },
      create: data,
      update: { expiresAt }
    })
  }
  async function own(jobId: string, context: JobContext) {
    const job = await media.mcpMediaJob.findUnique({ where: { id: jobId } })
    if (
      !job ||
      job.kind !== 'image_generation' ||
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
    deferred: boolean | 'output' = false,
    afterCommit?: () => Promise<void>
  ): Promise<T> {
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
    const finishActivity = await beginActivity(
      context,
      prepared.clientId,
      prepared.grantVersion,
      action === 'dispatch' ? context.jobId : undefined
    )
    try {
      await hooks.afterPrepare?.(action)
      let mediaCommitted = false
      const result = await journeys
        .$transaction(
          async (jtx) => {
            await jtx.$queryRaw`SELECT id FROM "Journey" WHERE id = ${context.journeyId} FOR SHARE`
            const profile = await jtx.journeyProfile.findUnique({
              where: { userId: context.userId }
            })
            const journey = await jtx.journey.findFirst({
              where: {
                ...mediaJourneyWhere(context.userId, context.journeyId),
                teamId: resource.teamId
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
            const value = await media.$transaction(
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
            mediaCommitted = true
            return value
          },
          { maxWait: 10000, timeout: 65000 }
        )
        .finally(async () => {
          if (mediaCommitted) await afterCommit?.()
        })
      if (action !== 'dispatch' && !deferred) await settle(prepared.permitId)
      return result
    } catch (error) {
      await recoverExecution(prepared.permitId).catch(() => undefined)
      throw error
    } finally {
      await finishActivity()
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
    input: Omit<Extract<MediaStart, { kind: 'image_generation' }>, 'journeyId'>
  ) {
    if (input.kind !== 'image_generation' || !generation) denied()
    return authorized(
      context,
      'admit',
      async (tx, { clientId, grantVersion, permissionHash, accept }) => {
        const reservation = await reserveMediaAllocation(tx, context, input)
        const payloadHash = fingerprint([context.journeyId, input])
        if (!reservation.created) {
          await accept()
          return reservation.id
        }
        await checkGenerationUsage(tx, context.userId)
        const active = await tx.mcpMediaJob.count({
          where: {
            userId: context.userId,
            active: true,
            kind: 'image_generation'
          }
        })
        if (active >= 1) throw new Error('LIMIT_EXCEEDED')
        await accept()
        const now = await clock(tx)
        const team = await journeys.journey.findUniqueOrThrow({
          where: { id: context.journeyId },
          select: { teamId: true }
        })
        const job = await tx.mcpMediaJob.create({
          data: {
            id: reservation.id,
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
            generationPrompt: input.prompt,
            state: 'dispatch_pending',
            transferCompletedAt: now,
            // Cloudflare Images rejects a bare UUID as a custom ID.
            providerId: `mcp-${randomUUID()}`,
            admittedAt: now,
            transferDeadline: new Date(now.getTime() + 1800000)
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
      active: job.active,
      ...(job.state === 'ready'
        ? {
            asset: { source: 'upload', jobId: job.id, id: job.providerId },
            attachment:
              'Separate current-revision journey_edit required. Successful library assets survive cancellation and content undo.'
          }
        : {}),
      ...{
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
          (job.dispatchedAt ?? job.admittedAt).getTime() + generationWindowMs
        ).toISOString(),
        operationsRequired:
          job.active &&
          !!job.dispatchedAt &&
          job.dispatchedAt.getTime() + generationWindowMs <= now.getTime()
      }
    }
  }
  async function readResult(
    context: JobContext,
    jobId: string,
    output: boolean,
    receiptRequest?: GenerationReceiptRequest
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
        const now = await clock(tx)
        if (receiptRequest?.tool === 'journey_media_start') {
          const { journeyId: _journeyId, ...input } = receiptRequest.input
          if (
            job.key !== input.idempotencyKey ||
            job.payloadHash !== fingerprint([context.journeyId, input])
          )
            denied()
        }
        let cancellation: unknown
        if (receiptRequest?.tool === 'journey_media_cancel') {
          const receipt = await tx.mcpMediaCancellation.findUnique({
            where: {
              connectionId_key: {
                connectionId: context.connectionId,
                key: receiptRequest.input.idempotencyKey
              }
            }
          })
          if (!receipt || receipt.jobId !== jobId) {
            if (
              !receipt &&
              !(await startKeyExists(
                tx,
                context,
                receiptRequest.input.idempotencyKey
              ))
            )
              denied()
            return {
              data: readFailure.parse({
                contractVersion: '1',
                kind: 'read_failure',
                code: 'IDEMPOTENCY_KEY_REUSED'
              }),
              permitId
            }
          }
          cancellation =
            !receipt.outcome || receipt.resultExpiresAt <= now
              ? { code: 'RESULT_EXPIRED' }
              : receipt.outcome
        }
        return {
          data: {
            ...describeJob(job, now),
            ...(cancellation ? { cancellation } : {})
          },
          permitId
        }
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
  async function observeForOutput(
    context: JobContext,
    request: GenerationReceiptRequest
  ) {
    if (request.tool === 'journey_media_cancel')
      return readResult(context, request.input.jobId, true, request)
    if (request.input.kind !== 'image_generation') denied()
    const job = await media.mcpMediaJob.findUnique({
      where: {
        connectionId_key: {
          connectionId: context.connectionId,
          key: request.input.idempotencyKey
        }
      }
    })
    if (!job) denied()
    return readResult(context, job.id, true, request)
  }
  async function dispatch(context: JobContext, jobId: string) {
    const job = await own(jobId, context)
    const finishActivity = await beginActivity(
      context,
      job.clientId,
      job.progressionGrantVersion ?? 0,
      jobId
    )
    try {
      await dispatchActive(context, jobId)
    } finally {
      await finishActivity()
    }
  }
  async function dispatchActive(context: JobContext, jobId: string) {
    await own(jobId, context)
    const {
      permitId: receiptId,
      providerId,
      prompt,
      activityJob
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
        if (!generation || !job.generationPrompt) denied()
        await accept()
        await tx.mcpMediaExecution.update({
          where: { id: permitId },
          data: { jobId }
        })
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            dispatchReceiptId: permitId
          }
        })
        return {
          permitId,
          providerId: job.providerId,
          prompt: job.generationPrompt,
          activityJob: job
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
        const now = await checkGenerationUsage(tx, context.userId)
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            dispatchedAt: now,
            generationPrompt: null
          }
        })
        await tx.mcpMediaExecution.update({
          where: { id: receiptId },
          data: { status: 'sending' }
        })
        await tx.mcpMediaJob.update({
          where: { id: jobId },
          data: {
            state: 'processing'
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
    let outcome: 'rejected' | 'processing' | 'ready' | 'unknown'
    await generationActivity(activityJob, 'uncertain', true)
    try {
      outcome = await generation!.dispatch(providerId, prompt!) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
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
      await tx.mcpMediaExecution.update({
        where: { id: receiptId },
        data: {
          status: outcome === 'rejected' ? 'rejected' : 'settled',
          completedAt: await clock(tx)
        }
      })
      return outcome !== 'rejected'
    })
    await generationActivity(activityJob, generationActivityState(outcome))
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
  async function reconcileJob(jobId: string, immediate = false) {
    const known = await media.mcpMediaJob.findUniqueOrThrow({
      where: { id: jobId }
    })
    if (!known.dispatchReceiptId || !known.active) return
    if (known.kind !== 'image_generation') return
    const execution = await media.mcpMediaExecution.findUniqueOrThrow({
      where: { id: known.dispatchReceiptId }
    })
    if (
      known.kind === 'image_generation' &&
      execution.status !== 'rejected' &&
      !(await reserveGenerationObservation(jobId, immediate))
    )
      return
    const finishActivity = await beginGenerationPollActivity(known)
    try {
      const status =
        execution.status === 'rejected'
          ? 'rejected'
          : ((await generation
              ?.status(known.providerId)
              .catch(() => 'unknown' as const)) ?? 'unknown')
      await generationActivity(known, generationActivityState(status))
      if (status === 'unknown') {
        if (known.kind === 'image_generation') {
          await media.mcpMediaJob.updateMany({
            where: {
              id: jobId,
              active: true,
              state: 'processing',
              dispatchedAt: {
                lte: new Date(
                  Date.now() -
                    (config.generationObservationMs ?? 15 * 60 * 1000)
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
                    job.kind === 'image_generation' &&
                    job.dispatchedAt &&
                    job.dispatchedAt.getTime() +
                      (config.generationObservationMs ?? 15 * 60 * 1000) <=
                      Date.now()
                      ? 'reconciling'
                      : 'processing',
                  transferCompletedAt:
                    job.transferCompletedAt ?? (await clock(tx))
                }
              })
            return true
          }
          const metadata = generatedImageMetadata.parse(
            typeof status === 'object' ? status.metadata : undefined
          )
          await tx.cloudflareImage.upsert({
            where: { id: job.providerId },
            create: {
              id: job.providerId,
              userId: job.userId,
              teamId: job.teamId,
              uploaded: true,
              blurhash: metadata.blurhash,
              isAi: true
            },
            update: { uploaded: true, blurhash: metadata.blurhash }
          })
          await terminalJob(tx, job, 'ready')
          return true
        },
        { timeout: 60000 }
      )
      if (settled) await settle(known.dispatchReceiptId)
    } finally {
      await finishActivity()
    }
  }
  async function startKeyExists(
    tx: Transaction,
    context: JobContext,
    key: string
  ) {
    const where = {
      connectionId_key: { connectionId: context.connectionId, key }
    }
    return !!(
      (await tx.mcpMediaAllocation.findUnique({ where })) ||
      (await tx.mcpMediaJob.findUnique({ where }))
    )
  }
  async function cancel(context: JobContext, jobId: string, key: string) {
    const job = await own(jobId, context)
    return authorized(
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
        if (await startKeyExists(tx, context, key))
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
      },
      false,
      () => generationActivity(job, 'finished')
    )
  }
  async function recover() {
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
          await reconcileJob(job.id, false).catch(() => undefined)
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
            where: {
              connectionId: job.connectionId,
              outcome: { not: Prisma.DbNull }
            },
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
      where: {
        resultExpiresAt: { lte: new Date() },
        outcome: { not: Prisma.DbNull }
      },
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
    holdOutput,
    closeOutput,
    admit,
    result,
    resultForOutput,
    observeForOutput,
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
