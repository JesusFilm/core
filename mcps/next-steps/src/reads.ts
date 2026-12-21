import { z } from 'zod'

import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import type { AuthoringFeature } from '@core/yoga/mcp/authoringContract'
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
  postJson,
  readFailure,
  readResult,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { projectCapabilities } from './authoringCapabilities'
import type { AuthoringFeatures } from './authoringFeatures'
import type { McpConfig } from './config'

export function createReadSession(
  config: McpConfig,
  token: string,
  executorId: string,
  features?: AuthoringFeatures,
  deadlineAt = Date.now() + config.requestDeadlineMs
) {
  const releases: Array<{
    credential: string
    request: ReadRequest
    dataHash: string
    mediaAvailability?: MediaAvailability
    capabilityProjection?: {
      contractVersion: '1'
      availableFeatures: AuthoringFeature[]
    }
  }> = []
  let outputClosed = false
  let dataStarted = false
  const exchange = async (request: ReadRequest) => {
    dataStarted = true
    return z
      .object({ credential: z.string() })
      .parse(
        await postJson(
          `${config.authorityUrl!.origin}/internal/reads/exchange`,
          { token, request, executorId },
          `Bearer ${config.exchangeSecret!}`
        )
      ).credential
  }
  const evaluate = async (credential: string): Promise<AuthoringFeature[]> => {
    if (!config.authoring || !features) return []
    const claims = verifyReadCredential(credential, config.authoring)
    if (!isDynamicPolicy(claims) || claims.mode !== 'edit') return []
    // Cap optional discovery work and reserve the output recheck's 15s budget.
    // Shorter configured requests reserve three quarters of their total budget.
    const timeoutMs = Math.min(
      250,
      deadlineAt - Date.now() - Math.min(15000, config.requestDeadlineMs * 0.75)
    )
    if (timeoutMs <= 0) return []
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        Promise.resolve()
          .then(() => features.evaluate(claims.subject))
          .catch(() => []),
        new Promise<AuthoringFeature[]>((resolve) => {
          timer = setTimeout(() => resolve([]), timeoutMs)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  const authorize = async (body: Buffer): Promise<void> => {
    if (outputClosed) throw new Error('Sender closed')
    for (const release of releases) {
      if (outputClosed) throw new Error('Sender closed')
      z.object({ permitId: z.string().uuid() }).parse(
        await postJson(
          new URL('/mcp/reads', config.gatewayUrl).href,
          {
            ...release,
            credential: undefined,
            stage: 'output',
            outputHash: fingerprint(body.toString('utf8'))
          },
          `MCP ${release.credential}`,
          // Output repeats the owning ACL, media and grant checks.
          15000
        )
      )
    }
  }
  const session = {
    async features(): Promise<AuthoringFeature[]> {
      if (outputClosed) throw new Error('Sender closed')
      if (!config.authoring || !features) return []
      const credential = await exchange({
        tool: 'journeys_list',
        input: { limit: 20 }
      })
      const available = await evaluate(credential)
      if (outputClosed) throw new Error('Sender closed')
      return available
    },
    async read(request: ReadRequest): Promise<ReadResult> {
      if (outputClosed) throw new Error('Sender closed')
      dataStarted = true
      const credential = await exchange(request)
      if (outputClosed) throw new Error('Sender closed')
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
        if (outputClosed) throw new Error('Sender closed')
      }
      const response = z.object({ data: readResult }).parse(
        await postJson(
          new URL('/mcp/reads', config.gatewayUrl).href,
          {
            request,
            stage: 'read',
            ...(config.authoring &&
            ['journey_edit', 'journey_undo', 'journey_redo'].includes(
              request.tool
            )
              ? { authoringContractVersion: '2' }
              : {})
          },
          `MCP ${credential}`,
          // Owning writes plan and execute within the gateway's 15s budget.
          15000
        )
      )
      if (outputClosed) throw new Error('Sender closed')
      assertStructuredResultSize(response.data)
      if (
        request.tool === 'journey_edit' ||
        request.tool === 'journey_operation_get' ||
        request.tool === 'journey_undo' ||
        request.tool === 'journey_redo'
      )
        operationResult.parse(response.data)
      else if (request.tool === 'journey_activity')
        activityResult.parse(response.data)
      else if (request.tool === 'journey_history')
        historyResult.or(operationResult).parse(response.data)
      else if (response.data.kind === 'read_failure')
        readFailure.parse(response.data)
      const release: (typeof releases)[number] = {
        credential,
        request,
        dataHash: fingerprint(response.data)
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
        const available = await evaluate(credential)
        if (outputClosed) throw new Error('Sender closed')
        // Project only capabilities after retaining the complete owner hash.
        // authorizeOutput still checks that original payload and the actual wire body.
        if (
          config.authoring ||
          request.tool === 'journey_read' ||
          request.tool === 'journey_history'
        ) {
          if (config.authoring)
            release.capabilityProjection = {
              contractVersion: '1',
              availableFeatures: available
            }
          const projected = projectCapabilities(response.data, available)
          assertStructuredResultSize(projected)
          return projected
        }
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
          Date.now() >= deadlineAt ||
          releases.length !== 1 ||
          release.request.tool !== 'journey_media_report_failure'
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
          envelope.data.result.structuredContent.kind !== 'media_upload' ||
          envelope.data.result.structuredContent.state !== 'failed' ||
          fingerprint(envelope.data.result.structuredContent) !==
            release.dataHash
        )
          throw error
        releases.length = 0
        const data = await session.read(release.request)
        if (data.kind !== 'media_upload') throw error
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
