import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { McpMediaExecution, PrismaClient } from '@core/prisma/media/client'
import { fingerprint, postJson } from '@core/yoga/mcp/readContract'

import { logger } from '../logger'

import { mediaExecutorIdentity, mediaExecutorStopped } from './mcpMediaExecutor'
import type { McpUploadContext } from './mcpMediaUpload'
import { retainUndispatchedUpload } from './mcpMediaUploadEvidence'

/** File uploads use ordinary records and resolvers. Only their bounded provider
 * effect shares the existing Media permission coordinator and executor journal. */
export function createUploadExecutor(
  config: { authorityUrl: string; authoritySecret: string },
  db: PrismaClient
) {
  const authority = (action: string, body: unknown) =>
    postJson(
      new URL(`/internal/reads/media-jobs/${action}`, config.authorityUrl).href,
      body,
      `Bearer ${config.authoritySecret}`
    )
  async function report(id: string) {
    const receipt = await db.mcpMediaExecution.findUniqueOrThrow({
      where: { id }
    })
    if (
      !['upload_settled', 'upload_fenced', 'upload_abandoned'].includes(
        receipt.status
      )
    )
      return
    const evidence = z
      .object({
        undispatched: z.literal(true),
        uploadClaim: z.object({
          connectionId: z.string(),
          key: z.string(),
          userId: z.string(),
          kind: z.enum(['image_upload', 'video_upload']),
          resourceId: z.string(),
          payloadHash: z.string()
        })
      })
      .safeParse(receipt.staging)
    if (evidence.success)
      await retainUndispatchedUpload(db, evidence.data.uploadClaim)
    if (receipt.status !== 'upload_abandoned')
      z.object({ settled: z.literal(true) }).parse(
        await authority('settle', { permitId: id })
      )
    await db.mcpMediaExecution.update({
      where: { id },
      data: { reportedAt: new Date() }
    })
  }
  async function run<T>(
    context: McpUploadContext,
    operation: () => Promise<T>
  ): Promise<T> {
    await context.check()
    const prepared = z
      .object({ permitId: z.string().uuid(), grantVersion: z.number().int() })
      .parse(
        await authority('prepare', {
          userId: context.userId,
          connectionId: context.connectionId,
          journeyId: context.journeyId,
          teamId: context.teamId,
          executorId: randomUUID(),
          action: 'dispatch',
          requestHash: fingerprint(context.input)
        })
      )
    const id = prepared.permitId
    const request = context.input
    const allocation =
      request.tool === 'journey_media_start'
        ? await db.mcpMediaAllocation.findUnique({
            where: {
              connectionId_key: {
                connectionId: context.connectionId,
                key: request.input.idempotencyKey
              }
            }
          })
        : null
    const uploadClaim = allocation
      ? {
          connectionId: allocation.connectionId,
          key: allocation.key,
          userId: allocation.userId,
          kind: allocation.kind,
          resourceId: allocation.resourceId,
          payloadHash: allocation.payloadHash
        }
      : undefined
    await db.mcpMediaExecution.create({
      data: {
        id,
        status: 'upload_prepared',
        ...(uploadClaim ? { staging: { uploadClaim } } : {}),
        executor: await mediaExecutorIdentity()
      }
    })
    let sending = false
    try {
      if (prepared.grantVersion !== context.grantVersion)
        throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      await context.check()
      z.object({ accepted: z.literal(true) }).parse(
        await authority('accept', { permitId: id })
      )
      await context.check()
      const started = await db.mcpMediaExecution.updateMany({
        where: { id, status: 'upload_prepared' },
        data: { status: 'upload_sending' }
      })
      if (started.count !== 1) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      sending = true
      return await operation()
    } finally {
      // Even an ambiguous provider response cannot cause another allocation:
      // the ordinary asset reservation persists. This executor has stopped.
      await db.mcpMediaExecution.updateMany({
        where: { id, status: sending ? 'upload_sending' : 'upload_prepared' },
        data: {
          status: sending ? 'upload_settled' : 'upload_fenced',
          completedAt: new Date(),
          ...(!sending && uploadClaim
            ? { staging: { uploadClaim, undispatched: true } }
            : {})
        }
      })
      await report(id)
    }
  }
  async function recoverReceipt(receipt: McpMediaExecution) {
    if (
      (['upload_reserved', 'upload_prepared'].includes(receipt.status) &&
        receipt.createdAt.getTime() + 120000 <= Date.now()) ||
      (receipt.status === 'upload_sending' &&
        (await mediaExecutorStopped(receipt.executor)))
    ) {
      // A CAS fences an unsent callback. A sending callback additionally
      // requires positive process/task termination, never elapsed time.
      await db.mcpMediaExecution.updateMany({
        where: { id: receipt.id, status: receipt.status },
        data: {
          status:
            receipt.status === 'upload_reserved'
              ? 'upload_abandoned'
              : 'upload_fenced',
          completedAt: new Date(),
          ...(['upload_reserved', 'upload_prepared'].includes(receipt.status)
            ? {
                staging: {
                  ...(receipt.staging &&
                  typeof receipt.staging === 'object' &&
                  !Array.isArray(receipt.staging)
                    ? receipt.staging
                    : {}),
                  undispatched: true
                }
              }
            : {})
        }
      })
    }
    await report(receipt.id)
  }
  async function recover() {
    let after: string | undefined
    while (true) {
      const pending = await db.mcpMediaExecution.findMany({
        where: {
          reportedAt: null,
          status: {
            in: [
              'upload_reserved',
              'upload_abandoned',
              'upload_prepared',
              'upload_sending',
              'upload_settled',
              'upload_fenced'
            ]
          },
          ...(after ? { id: { gt: after } } : {})
        },
        orderBy: { id: 'asc' },
        take: 100
      })
      if (!pending.length) return
      after = pending[pending.length - 1].id
      for (const receipt of pending)
        await recoverReceipt(receipt).catch(() => {
          logger.error({
            event: 'mcp_media_upload_execution_reconciliation_failed',
            phase: 'receipt'
          })
        })
      if (pending.length < 100) return
    }
  }
  return { run, recover }
}
export type UploadExecutor = ReturnType<typeof createUploadExecutor>
