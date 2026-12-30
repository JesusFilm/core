import type { Plugin } from 'graphql-yoga'
import { z } from 'zod'

import { prisma as journeys } from '@core/prisma/journeys/client'
import { prisma as languages } from '@core/prisma/languages/client'
import {
  configureMediaWriteGuard,
  mediaRootClient,
  prisma
} from '@core/prisma/media/client'
import { createMediaAvailabilityHandler } from '@core/yoga/mcp/mediaAvailability'
import { readTrustSchema, serviceUrl } from '@core/yoga/mcp/readContract'

import { logger } from '../logger'

import {
  type ImageGenerationProvider,
  cloudflareGenerationProvider
} from './mcpImageGenerationProvider'
import { configuredApiMedia } from './mcpMediaAvailability'
import { mediaJobHttp } from './mcpMediaJobHttp'
import { createMediaJobs } from './mcpMediaJobs'
import { createMediaMutationGuard } from './mcpMediaMutations'
import { mediaProviders } from './mcpMediaProviders'
import { createMediaSourceHandler, useMcpMediaSources } from './mcpMediaSources'
import { createUploadContext } from './mcpMediaUpload'
import { createUploadExecutor } from './mcpMediaUploadExecution'
import {
  createUploadLifecycle,
  uploadObserver
} from './mcpMediaUploadLifecycle'

export function mediaRuntime(
  env: NodeJS.ProcessEnv,
  dependencies: {
    media?: Parameters<typeof createMediaSourceHandler>[1]
    journeys?: Parameters<typeof createMediaSourceHandler>[2]
    languages?: Parameters<typeof createMediaSourceHandler>[3]
    providers?: Parameters<typeof createMediaSourceHandler>[4]
    scheduleBackgroundWork?: (work: () => void) => void
    generation?: {
      provider: ImageGenerationProvider
      hooks?: Parameters<typeof createMediaJobs>[3]
      scheduleProcessing?: (work: () => Promise<void>) => void
    }
  } = {}
) {
  const availability = configuredApiMedia(env)
  if (!env.MCP_MEDIA_ENABLED || env.MCP_MEDIA_ENABLED === 'false')
    return {
      plugins: [useMcpMediaSources()],
      mutations: undefined,
      uploadContext: undefined
    }
  if (env.MCP_MEDIA_ENABLED !== 'true')
    throw new Error('Invalid media configuration')
  const config = readTrustSchema
    .extend({
      internalSecret: z.string().min(32),
      authoritySecret: z.string().min(32),
      authorityUrl: serviceUrl,
      mutationSecret: z.string().min(32),
      imageAccount: z.string().regex(/^[a-zA-Z0-9_-]+$/)
    })
    .parse({
      issuer: env.MCP_READ_ISSUER,
      audience: env.MCP_READ_GATEWAY_AUDIENCE,
      environment: env.MCP_READ_ENVIRONMENT,
      publicKey: JSON.parse(env.MCP_READ_PUBLIC_KEY ?? 'null'),
      internalSecret: env.MEDIA_MCP_INTERNAL_SECRET,
      authoritySecret: env.MEDIA_MCP_AUTHORITY_SECRET,
      authorityUrl: env.MCP_READ_AUTHORITY_URL,
      mutationSecret: env.MCP_PERMISSION_MEDIA_SECRET,
      imageAccount: env.CLOUDFLARE_IMAGE_ACCOUNT
    })
  const mutations = createMediaMutationGuard(
    {
      authorityUrl: config.authorityUrl,
      authoritySecret: config.mutationSecret
    },
    dependencies.media ?? mediaRootClient
  )
  configureMediaWriteGuard((intent, operation, options) =>
    mutations.run(intent, operation, false, options)
  )
  const handler = createMediaSourceHandler(
    config,
    dependencies.media ?? prisma,
    dependencies.journeys ?? journeys,
    dependencies.languages ?? languages,
    dependencies.providers ?? mediaProviders(env)
  )
  const generation = availability.imageGeneration
    ? z
        .object({
          generationPollIntervalMs: z.coerce
            .number()
            .int()
            .min(1000)
            .max(300000)
            .default(10000),
          generationObservationMs: z.coerce
            .number()
            .int()
            .min(1000)
            .max(86400000)
            .default(900000)
        })
        .parse({
          generationPollIntervalMs: env.MCP_GENERATION_POLL_INTERVAL_MS,
          generationObservationMs: env.MCP_GENERATION_OBSERVATION_MS
        })
    : undefined
  const jobs = generation
    ? createMediaJobs(
        {
          ...generation,
          authorityUrl: config.authorityUrl,
          authoritySecret: config.authoritySecret
        },
        dependencies.media ?? mediaRootClient,
        dependencies.journeys ?? journeys,
        dependencies.generation?.hooks,
        dependencies.generation?.provider ?? cloudflareGenerationProvider(env)
      )
    : undefined
  const uploadExecutor = createUploadExecutor(
    config,
    dependencies.media ?? mediaRootClient
  )
  const uploadLifecycle = createUploadLifecycle(
    dependencies.media ?? mediaRootClient,
    uploadObserver(env)
  )
  return {
    mutations,
    jobs,
    uploadContext: createUploadContext(
      config,
      dependencies.journeys ?? journeys,
      availability,
      uploadExecutor
    ),
    plugins: [
      {
        async onRequest(payload) {
          const { request } = payload
          if (new URL(request.url).pathname !== '/mcp/media-capabilities')
            return
          payload.endResponse(
            await createMediaAvailabilityHandler(
              config,
              config.internalSecret,
              availability
            )(request)
          )
        }
      } satisfies Plugin,
      ...(jobs ? [mediaJobHttp(config, jobs)] : []),
      useMcpMediaSources(handler),
      mutations.plugin,
      {
        onPluginInit() {
          let processing: Promise<void> | undefined
          const runProcessing = () => {
            if (!jobs) return Promise.resolve()
            processing ??= jobs.processQueuedGeneration().finally(() => {
              processing = undefined
            })
            return processing
          }
          dependencies.generation?.scheduleProcessing?.(runProcessing)
          const runBackgroundWork = () => {
            void uploadLifecycle.recover().catch(() => {
              logger.error({
                event: 'mcp_media_upload_reconciliation_failed',
                phase: 'recover'
              })
            })
            void uploadExecutor.recover().catch(() => {
              logger.error({
                event: 'mcp_media_upload_execution_reconciliation_failed',
                phase: 'recover'
              })
            })
            void mutations.recover().catch(() => undefined)
            void jobs?.recover().catch(() => undefined)
            if (jobs && !dependencies.generation?.scheduleProcessing)
              void runProcessing().catch(() => undefined)
          }
          try {
            if (dependencies.scheduleBackgroundWork)
              dependencies.scheduleBackgroundWork(runBackgroundWork)
            else setInterval(runBackgroundWork, 10000).unref()
          } catch (error) {
            logger.error({ event: 'mcp_media_background_schedule_failed' })
            throw error
          }
        }
      }
    ]
  }
}
