import pino, { type Logger } from 'pino'
import { z } from 'zod'

import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  type AuthoringFeature,
  authoringTargeting
} from '@core/yoga/mcp/authoringContract'
import { historyResult, operationResult } from '@core/yoga/mcp/editContract'
import {
  type MediaAvailability,
  mediaAvailability
} from '@core/yoga/mcp/mediaAvailabilityContract'
import {
  type ReadRequest,
  type ReadResult,
  activityResult,
  assertStructuredResultSize,
  fingerprint,
  isContentWrite,
  postJson,
  readFailure,
  readResult,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { projectCapabilities } from './authoringCapabilities'
import type { AuthoringFeatures } from './authoringFeatures'
import type { McpConfig } from './config'

export async function isConnectionActive(
  config: McpConfig,
  token: string
): Promise<boolean> {
  return z
    .object({ active: z.boolean() })
    .strict()
    .parse(
      await postJson(
        `${config.authorityUrl!.origin}/internal/reads/authenticate`,
        { token },
        `Bearer ${config.exchangeSecret!}`,
        Math.min(5000, config.requestDeadlineMs)
      )
    ).active
}

export function createReadSession(
  config: McpConfig,
  token: string,
  executorId: string,
  features?: AuthoringFeatures,
  deadlineAt = Date.now() + config.requestDeadlineMs,
  logger: Pick<Logger, 'info'> = pino({ name: 'api-mcp', base: undefined })
) {
  const releases: Array<{
    credential: string
    request: ReadRequest
    dataHash: string
    bufferedDataHash: string
    committedRevision?: string
    withholdHistoryMedia?: true
    mediaAvailability?: MediaAvailability
    capabilityProjection?: {
      contractVersion: '1'
      availableFeatures: AuthoringFeature[]
    }
  }> = []
  let outputClosed = false
  let dataStarted = false
  let outputRefreshed = false
  const observeWrite = (
    request: ReadRequest,
    stage: 'owner' | 'output',
    outcome:
      | 'started'
      | 'receipt_received'
      | 'rejected'
      | 'unconfirmed'
      | 'released'
      | 'withheld',
    committedRevision?: string
  ) => {
    if (!isContentWrite(request.tool) || !('expectedRevision' in request.input))
      return
    logger.info({
      event: 'mcp_content_write',
      executorId,
      operation: request.tool,
      expectedRevision: request.input.expectedRevision,
      stage,
      outcome,
      ...(committedRevision ? { committedRevision } : {})
    })
  }
  const assertOutputOpen = () => {
    if (outputClosed) throw new Error('Sender closed')
    if (Date.now() >= deadlineAt) throw new Error('Request deadline exceeded')
  }
  const exchange = async (request: ReadRequest) => {
    dataStarted = true
    return z
      .object({ credential: z.string(), targeting: z.unknown().optional() })
      .parse(
        await postJson(
          `${config.authorityUrl!.origin}/internal/reads/exchange`,
          { token, request, executorId },
          `Bearer ${config.exchangeSecret!}`,
          Math.min(5000, deadlineAt - Date.now())
        )
      )
  }
  const evaluate = async (
    exchanged: Awaited<ReturnType<typeof exchange>>,
    operation: ReadRequest['tool']
  ): Promise<AuthoringFeature[]> => {
    if (!config.authoring || !features) return []
    const claims = verifyReadCredential(exchanged.credential, config.authoring)
    if (!isDynamicPolicy(claims) || claims.mode !== 'edit') return []
    const startedAt = Date.now()
    // Cap optional discovery work and reserve the output recheck's 15s budget.
    // Shorter configured requests reserve three quarters of their total budget.
    const timeoutMs = Math.min(
      250,
      deadlineAt - Date.now() - Math.min(15000, config.requestDeadlineMs * 0.75)
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    let outcome = 'budget_exhausted'
    try {
      if (timeoutMs <= 0) return []
      const targeting = authoringTargeting.safeParse(exchanged.targeting)
      if (
        exchanged.targeting !== undefined &&
        (!targeting.success || targeting.data.key !== claims.subject)
      ) {
        outcome = 'identity_mismatch'
        return []
      }
      const result = await Promise.race([
        Promise.resolve()
          .then(() =>
            targeting.success
              ? features.evaluate(claims.subject, targeting.data)
              : features.evaluate(claims.subject)
          )
          .then((available) => ({
            available,
            outcome: available.length ? 'available' : 'empty'
          }))
          .catch(() => ({ available: [], outcome: 'evaluator_error' })),
        new Promise<{ available: AuthoringFeature[]; outcome: string }>(
          (resolve) => {
            timer = setTimeout(
              () => resolve({ available: [], outcome: 'deadline' }),
              timeoutMs
            )
          }
        )
      ])
      outcome = result.outcome
      return result.available
    } finally {
      clearTimeout(timer)
      logger.info({
        event: 'mcp_discovery',
        requestId: claims.requestId,
        timestamp: new Date().toISOString(),
        operation,
        identitySource:
          exchanged.targeting === undefined ? 'firebase_fallback' : 'exchange',
        outcome,
        durationMs: Date.now() - startedAt,
        timeoutMs: Math.max(0, timeoutMs)
      })
    }
  }
  const authorize = async (body: Buffer): Promise<void> => {
    if (!releases.length) assertOutputOpen()
    for (const release of releases) {
      observeWrite(
        release.request,
        'output',
        'started',
        release.committedRevision
      )
      try {
        assertOutputOpen()
        z.object({ permitId: z.string().uuid() }).parse(
          await postJson(
            new URL('/mcp/reads', config.gatewayUrl).href,
            {
              request: release.request,
              dataHash: release.dataHash,
              mediaAvailability: release.mediaAvailability,
              capabilityProjection: release.capabilityProjection,
              withholdHistoryMedia: release.withholdHistoryMedia,
              stage: 'output',
              outputHash: fingerprint(body.toString('utf8'))
            },
            `MCP ${release.credential}`,
            // Output repeats the owning ACL, media and grant checks.
            Math.min(15000, deadlineAt - Date.now())
          )
        )
        assertOutputOpen()
        observeWrite(
          release.request,
          'output',
          'released',
          release.committedRevision
        )
      } catch (error) {
        observeWrite(
          release.request,
          'output',
          'withheld',
          release.committedRevision
        )
        throw error
      }
    }
  }
  const session = {
    async features(): Promise<AuthoringFeature[]> {
      if (outputClosed) throw new Error('Sender closed')
      if (!config.authoring || !features) return []
      const exchanged = await exchange({
        tool: 'journeys_list',
        input: { limit: 20 }
      })
      const available = await evaluate(exchanged, 'journeys_list')
      if (outputClosed) throw new Error('Sender closed')
      return available
    },
    async read(
      request: ReadRequest,
      withholdHistoryMedia?: true,
      observeMediaJob?: true
    ): Promise<ReadResult> {
      assertOutputOpen()
      dataStarted = true
      const exchanged = await exchange(request)
      const { credential } = exchanged
      assertOutputOpen()
      if (
        config.authoring &&
        ['journey_edit', 'journey_undo', 'journey_redo'].includes(request.tool)
      ) {
        // A version probe has no effects. Old gateway/owner parsers reject it
        // before the real write can reach an incompatible participant.
        z.object({ authoringContractVersion: z.literal('2') })
          .strict()
          .parse(
            await postJson(
              new URL('/mcp/reads', config.gatewayUrl).href,
              { request, stage: 'authoring' },
              `MCP ${credential}`
            )
          )
        assertOutputOpen()
      }
      let ownerResponse: unknown
      observeWrite(request, 'owner', 'started')
      try {
        ownerResponse = await postJson(
          new URL('/mcp/reads', config.gatewayUrl).href,
          {
            request,
            stage: 'read',
            ...(observeMediaJob ? { observeMediaJob } : {}),
            ...(withholdHistoryMedia ? { withholdHistoryMedia } : {}),
            ...(config.authoring &&
            ['journey_edit', 'journey_undo', 'journey_redo'].includes(
              request.tool
            )
              ? { authoringContractVersion: '2' }
              : {})
          },
          `MCP ${credential}`,
          // Owning writes plan and execute within the gateway's 15s budget.
          Math.min(15000, deadlineAt - Date.now())
        )
      } catch (error) {
        observeWrite(request, 'owner', 'unconfirmed')
        if (
          request.tool !== 'journey_history' ||
          withholdHistoryMedia ||
          outputClosed ||
          Date.now() >= deadlineAt
        )
          throw error
        return session.read(request, true)
      }
      let response: { data: ReadResult }
      let committedRevision: string | undefined
      try {
        response = z.object({ data: readResult }).parse(ownerResponse)
        assertStructuredResultSize(response.data)
        if (
          request.tool === 'journey_edit' ||
          request.tool === 'journey_operation_get' ||
          request.tool === 'journey_undo' ||
          request.tool === 'journey_redo'
        ) {
          const operation = operationResult.parse(response.data)
          if (operation.kind === 'historical_receipt')
            committedRevision = operation.committedRevision
        } else if (request.tool === 'journey_activity')
          activityResult.parse(response.data)
        else if (request.tool === 'journey_history')
          historyResult.or(operationResult).parse(response.data)
        else if (response.data.kind === 'read_failure')
          readFailure.parse(response.data)
      } catch (error) {
        observeWrite(request, 'owner', 'unconfirmed')
        throw error
      }
      const release: (typeof releases)[number] = {
        credential,
        request,
        dataHash: fingerprint(response.data),
        bufferedDataHash: fingerprint(response.data),
        ...(withholdHistoryMedia ? { withholdHistoryMedia } : {})
      }
      if (isContentWrite(request.tool)) {
        if (committedRevision) {
          release.committedRevision = committedRevision
          observeWrite(
            request,
            'owner',
            'receipt_received',
            release.committedRevision
          )
        } else {
          observeWrite(request, 'owner', 'rejected')
        }
      }
      try {
        assertOutputOpen()
      } catch (error) {
        observeWrite(request, 'output', 'withheld', committedRevision)
        throw error
      }
      releases.push(release)
      if (request.tool === 'journey_read' || request.tool === 'journeys_list') {
        const availability = mediaAvailability.safeParse(
          response.data.mediaAvailability
        )
        if (availability.success) release.mediaAvailability = availability.data
      }
      if (
        request.tool === 'journey_read' ||
        request.tool === 'journey_history' ||
        request.tool === 'journeys_list'
      ) {
        const available = await evaluate(exchanged, request.tool)
        if (outputClosed) throw new Error('Sender closed')
        // Project only capabilities after retaining the complete owner hash.
        // authorizeOutput still checks that original payload and the actual wire body.
        if (config.authoring)
          release.capabilityProjection = {
            contractVersion: '1',
            availableFeatures: available
          }
        const projected = projectCapabilities(response.data, available)
        assertStructuredResultSize(projected)
        release.bufferedDataHash = fingerprint(projected)
        return projected
      }
      return response.data
    },
    async authorizeOutput(
      body: Buffer,
      contentType = 'application/json'
    ): Promise<Buffer> {
      try {
        await authorize(body)
        return body
      } catch (error) {
        const release = releases[0]
        if (
          outputClosed ||
          outputRefreshed ||
          Date.now() >= deadlineAt ||
          releases.length !== 1 ||
          release.withholdHistoryMedia ||
          ![
            'journey_media_report_failure',
            'journey_media_status',
            'journey_media_start',
            'journey_media_cancel',
            'journey_history'
          ].includes(release.request.tool)
        )
          throw error
        const wire = body.toString('utf8')
        const eventStream =
          contentType.split(';', 1)[0].trim() === 'text/event-stream'
        const messages = eventStream
          ? wire
              .split(/\r?\n\r?\n/)
              .filter((frame) =>
                frame
                  .split(/\r?\n/)
                  .some((line) => line && !line.startsWith(':'))
              )
          : []
        const event =
          messages.length === 1 && /\r?\n\r?\n$/.test(wire)
            ? /^(event: message\r?\ndata: )([^\r\n]*)$/.exec(messages[0])
            : null
        if (eventStream && !event) throw error
        let value: unknown
        try {
          value = JSON.parse(event ? event[2] : wire)
        } catch {
          throw error
        }
        const envelope = z
          .object({
            jsonrpc: z.literal('2.0'),
            id: z.union([z.string(), z.number()]),
            result: z
              .object({
                structuredContent: z.record(z.string(), z.unknown())
              })
              .passthrough()
          })
          .passthrough()
          .safeParse(value)
        if (
          !envelope.success ||
          (release.request.tool === 'journey_media_report_failure'
            ? envelope.data.result.structuredContent.kind !== 'media_upload' ||
              envelope.data.result.structuredContent.state !== 'failed'
            : release.request.tool === 'journey_history'
              ? envelope.data.result.structuredContent.kind !==
                'journey_history'
              : !['media_upload', 'media_job'].includes(
                  String(envelope.data.result.structuredContent.kind)
                )) ||
          fingerprint(envelope.data.result.structuredContent) !==
            release.bufferedDataHash
        )
          throw error
        const observation: ReadRequest =
          release.request.tool === 'journey_media_status' &&
          release.request.input.kind === undefined
            ? {
                ...release.request,
                input: { ...release.request.input, resume: false }
              }
            : release.request
        const generationReceipt =
          release.request.tool === 'journey_media_cancel' ||
          (release.request.tool === 'journey_media_start' &&
            release.request.input.kind === 'image_generation')
        if (
          (['journey_media_start', 'journey_media_cancel'].includes(
            release.request.tool
          ) &&
            !generationReceipt) ||
          (generationReceipt &&
            envelope.data.result.structuredContent.kind !== 'media_job')
        )
          throw error
        outputRefreshed = true
        const data = await session.read(
          observation,
          release.request.tool === 'journey_history' ? true : undefined,
          generationReceipt ? true : undefined
        )
        if (
          data.kind !== envelope.data.result.structuredContent.kind ||
          (generationReceipt &&
            data.jobId !== envelope.data.result.structuredContent.jobId)
        )
          throw error
        releases.shift()
        const payload = JSON.stringify({
          ...envelope.data,
          result: { ...envelope.data.result, structuredContent: data }
        })
        const refreshed = Buffer.from(
          event
            ? wire.replace(messages[0], () => `${event[1]}${payload}`)
            : payload
        )
        await authorize(refreshed)
        return refreshed
      }
    },
    async settleOutput(): Promise<void> {
      outputClosed = true
      if (!dataStarted) return
      // Close admission for delayed unaccepted work too. This sender fence
      // settles only its own output permits, never an accepted owning save.
      await postJson(
        `${config.authorityUrl!.origin}/internal/reads/fence`,
        { executorId, executor: 'mcp' },
        `Bearer ${config.exchangeSecret!}`
      )
    }
  }
  return session
}
export type ReadSession = Omit<
  ReturnType<typeof createReadSession>,
  'features'
> & {
  features?: () => Promise<AuthoringFeature[]>
}
