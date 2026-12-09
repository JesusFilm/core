import type { ServerResponse } from 'node:http'

import type { Plugin } from 'graphql-yoga'
import { z } from 'zod'

import {
  boundedJson,
  fingerprint,
  internalSignature,
  maxTransportBytes,
  readRequest,
  safeReadError,
  sameSecret,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import type { MediaJobs } from './mcpMediaJobs'
import type { MediaSourcesConfig } from './mcpMediaSources'

export function mediaJobHttp(
  config: Omit<MediaSourcesConfig, 'flags'>,
  jobs: MediaJobs
): Plugin {
  return {
    async onRequest(payload) {
      const { request, serverContext } = payload
      const url = new URL(request.url, 'http://localhost')
      if (url.pathname !== '/mcp/media-jobs') return
      const headers = {
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }
      const privateResponse = async (
        context: Parameters<MediaJobs['result']>[0],
        jobId: string,
        cancellation?: unknown
      ) => {
        const response = (serverContext as { res?: ServerResponse }).res
        if (!response || response.destroyed || response.writableEnded)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        const { data, permitId } = await jobs.resultForOutput(context, jobId)
        if (response.closed || response.destroyed || response.writableEnded) {
          await jobs.closeOutput(permitId)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        }
        const close = () => {
          response.off('finish', close)
          response.off('close', close)
          void jobs.closeOutput(permitId).catch(() => undefined)
        }
        response.once('finish', close)
        response.once('close', close)
        payload.endResponse(
          Response.json(
            { data: { ...data, ...(cancellation ? { cancellation } : {}) } },
            { headers }
          )
        )
      }
      try {
        if (url.search || url.hash) throw new Error('VALIDATION_FAILED')
        if (url.pathname === '/mcp/media-jobs') {
          if (request.method !== 'POST' || request.headers.has('authorization'))
            throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
          const body = z
            .object({
              credential: z.string(),
              permitId: z.string().uuid(),
              request: readRequest,
              stage: z.enum(['read', 'output']).optional()
            })
            .strict()
            .parse(
              await boundedJson(new Response(request.body), maxTransportBytes)
            )
          if (
            !sameSecret(
              request.headers.get('x-mcp-signature') ?? '',
              internalSignature(
                body.credential,
                JSON.stringify(body),
                config.internalSecret
              )
            )
          )
            throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
          const claims = verifyReadCredential(body.credential, config)
          if (
            claims.requestHash !== fingerprint(body.request) ||
            ![
              'journey_media_start',
              'journey_media_status',
              'journey_media_cancel'
            ].includes(body.request.tool)
          )
            throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
          const input = body.request
          if (
            input.tool !== 'journey_media_start' &&
            input.tool !== 'journey_media_status' &&
            input.tool !== 'journey_media_cancel'
          )
            throw new Error('VALIDATION_FAILED')
          const context = jobs.fromClaims(claims, input.input.journeyId)
          let jobId: string
          if (input.tool === 'journey_media_start') {
            if (input.input.kind !== 'image_generation')
              throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
            const { journeyId: _journeyId, ...start } = input.input
            jobId = await jobs.admit(context, start)
          } else {
            if (input.tool === 'journey_media_status' && input.input.kind)
              throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
            jobId = input.input.jobId
          }
          if (
            body.stage !== 'output' &&
            input.tool === 'journey_media_status' &&
            input.input.resume === true
          )
            await jobs.resume(context, jobId, {
              deferProcessing:
                (await jobs.own(jobId, context)).kind === 'image_generation'
            })
          const cancellation =
            input.tool === 'journey_media_cancel'
              ? await jobs.cancel(context, jobId, input.input.idempotencyKey)
              : undefined
          await privateResponse(context, jobId, cancellation)
          return
        }
      } catch (error) {
        payload.endResponse(
          Response.json(
            { error: safeReadError(error) },
            { status: 403, headers }
          )
        )
      }
    }
  }
}
