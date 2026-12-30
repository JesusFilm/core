import type {
  McpMediaAllocation,
  McpMediaLegacyUpload,
  Prisma,
  PrismaClient
} from '@core/prisma/media/client'

import { logger } from '../logger'
import { getUpload, getVideo } from '../schema/mux/video/service'

import { cloudflareUploadProvider } from './mcpImageProvider'
import {
  type UploadIdentity,
  type UploadObservation,
  retainAllocatedUploadObservation,
  retainLegacyUpload,
  withUploadUserLock
} from './mcpMediaUploadEvidence'

export type { UploadObservation } from './mcpMediaUploadEvidence'
export type UploadObserver = (
  allocation: UploadIdentity
) => Promise<UploadObservation>

export function uploadObserver(env: NodeJS.ProcessEnv): UploadObserver {
  return async (allocation) => {
    if (allocation.kind === 'image_upload') {
      const status = await cloudflareUploadProvider(env).status(
        allocation.uploadProviderId ?? allocation.resourceId
      )
      return status === 'ready' ? { terminal: 'cloudflare:ready' } : {}
    }
    let assetId = allocation.uploadAssetId
    if (!assetId) {
      if (!allocation.uploadProviderId) return {}
      const upload = await getUpload(allocation.uploadProviderId, true, true)
      if (upload.id !== allocation.uploadProviderId) return {}
      if (
        upload.status === 'errored' ||
        upload.status === 'cancelled' ||
        upload.status === 'timed_out'
      )
        return { terminal: `mux_upload:${upload.status}` }
      if (upload.status !== 'asset_created' || !upload.asset_id) return {}
      assetId = upload.asset_id
    }
    try {
      const asset = await getVideo(assetId, true, true)
      if (asset.id !== assetId) return { assetId }
      if (asset.status === 'ready' || asset.status === 'errored')
        return { assetId, terminal: `mux_asset:${asset.status}` }
    } catch {
      return { assetId }
    }
    return { assetId }
  }
}

type Candidate = { scheduled: boolean } & (
  | {
      source: 'allocation'
      connectionId: string
      key: string
      userId: string
      kind: string
      resourceId: string
    }
  | { source: 'legacy'; userId: string; kind: string; resourceId: string }
)
type UploadRecord = McpMediaAllocation | McpMediaLegacyUpload

/** Leases only schedule observation. They never prove that provider work ended. */
export function createUploadLifecycle(
  media: PrismaClient,
  observe: UploadObserver
) {
  let running: Promise<void> | undefined
  let preferScheduled = false
  let unscheduledCursor: string[] = []
  let overdueCursor: string[] = []
  const identity = (current: UploadRecord): UploadIdentity => ({
    kind: current.kind,
    resourceId: 'resourceId' in current ? current.resourceId : current.id,
    uploadProviderId: current.uploadProviderId,
    uploadAssetId: current.uploadAssetId
  })
  async function read(
    tx: Prisma.TransactionClient,
    candidate: Candidate,
    allowAllocated = false
  ): Promise<UploadRecord | undefined> {
    if (candidate.source === 'allocation')
      return (
        (await tx.mcpMediaAllocation.findUnique({
          where: {
            connectionId_key: {
              connectionId: candidate.connectionId,
              key: candidate.key
            }
          }
        })) ?? undefined
      )
    if (
      !allowAllocated &&
      (await tx.mcpMediaAllocation.findFirst({
        where: { kind: candidate.kind, resourceId: candidate.resourceId }
      }))
    )
      return
    const prior = await tx.mcpMediaLegacyUpload.findUnique({
      where: { kind_id: { kind: candidate.kind, id: candidate.resourceId } }
    })
    if (prior) return prior
    const ordinary =
      candidate.kind === 'image_upload'
        ? await tx.cloudflareImage.findUnique({
            where: { id: candidate.resourceId }
          })
        : await tx.muxVideo.findUnique({ where: { id: candidate.resourceId } })
    if (!ordinary?.mcpUpload || ordinary.userId !== candidate.userId) return
    return retainLegacyUpload(tx, {
      id: ordinary.id,
      kind: candidate.kind,
      userId: ordinary.userId,
      teamId: ordinary.teamId,
      mcpUpload: ordinary.mcpUpload,
      uploadProviderId:
        candidate.kind === 'image_upload'
          ? ordinary.id
          : 'uploadId' in ordinary
            ? ordinary.uploadId
            : null,
      uploadAssetId: 'assetId' in ordinary ? ordinary.assetId : null
    })
  }
  async function update(
    tx: Prisma.TransactionClient,
    candidate: Candidate,
    data: Prisma.McpMediaAllocationUpdateInput
  ) {
    if (candidate.source === 'allocation')
      return tx.mcpMediaAllocation.update({
        where: {
          connectionId_key: {
            connectionId: candidate.connectionId,
            key: candidate.key
          }
        },
        data
      })
    return tx.mcpMediaLegacyUpload.update({
      where: { kind_id: { kind: candidate.kind, id: candidate.resourceId } },
      data
    })
  }
  async function recover() {
    const candidates = await media.$queryRaw<Candidate[]>`SELECT *,
      "uploadNextObservationAt" IS NOT NULL AS scheduled FROM (
      SELECT 'allocation' AS source, "connectionId", key, "userId", kind,
        "resourceId", "uploadNextObservationAt" FROM "McpMediaAllocation"
        WHERE kind IN ('image_upload', 'video_upload') AND "uploadTerminal" IS NULL
      UNION ALL
      SELECT 'legacy', NULL, NULL, "userId", kind, id, "uploadNextObservationAt"
        FROM "McpMediaLegacyUpload" legacy
        WHERE kind IN ('image_upload', 'video_upload') AND "uploadTerminal" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation.kind = legacy.kind AND allocation."resourceId" = legacy.id)
      UNION ALL
      SELECT 'legacy', NULL, NULL, "userId", 'image_upload', id, NULL
        FROM "CloudflareImage" image WHERE "mcpUpload" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation.kind = 'image_upload' AND allocation."resourceId" = image.id)
        AND NOT EXISTS (SELECT 1 FROM "McpMediaLegacyUpload" legacy
          WHERE legacy.kind = 'image_upload' AND legacy.id = image.id)
      UNION ALL
      SELECT 'legacy', NULL, NULL, "userId", 'video_upload', id, NULL
        FROM "MuxVideo" video WHERE "mcpUpload" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation.kind = 'video_upload' AND allocation."resourceId" = video.id)
        AND NOT EXISTS (SELECT 1 FROM "McpMediaLegacyUpload" legacy
          WHERE legacy.kind = 'video_upload' AND legacy.id = video.id)
    ) upload_observation_candidates
    WHERE "uploadNextObservationAt" IS NULL OR "uploadNextObservationAt" <= clock_timestamp()
    ORDER BY ("uploadNextObservationAt" IS NOT NULL) = ${preferScheduled} DESC,
      ARRAY[source, COALESCE("connectionId", ''), COALESCE(key, ''), kind, "resourceId"] >
        CASE WHEN "uploadNextObservationAt" IS NULL THEN ${unscheduledCursor}::text[]
          ELSE ${overdueCursor}::text[] END DESC,
      source, COALESCE("connectionId", ''), COALESCE(key, ''), kind, "resourceId"
    LIMIT 10`
    preferScheduled = !preferScheduled
    for (const candidate of candidates) {
      const cursor = [
        candidate.source,
        candidate.source === 'allocation' ? candidate.connectionId : '',
        candidate.source === 'allocation' ? candidate.key : '',
        candidate.kind,
        candidate.resourceId
      ]
      if (candidate.scheduled) overdueCursor = cursor
      else unscheduledCursor = cursor
      let phase: 'claim' | 'record_observation' = 'claim'
      await (async () => {
        const claimed = await withUploadUserLock(
          media,
          candidate.userId,
          async (tx, now) => {
            const current = await read(tx, candidate)
            if (
              !current ||
              current.userId !== candidate.userId ||
              current.kind !== candidate.kind ||
              identity(current).resourceId !== candidate.resourceId ||
              current.uploadTerminal ||
              (current.uploadNextObservationAt &&
                current.uploadNextObservationAt > now)
            )
              return
            let providerId = current.uploadProviderId,
              assetId = current.uploadAssetId
            if (!providerId || !assetId) {
              if (current.kind === 'image_upload')
                providerId ??= candidate.resourceId
              else {
                const video = await tx.muxVideo.findUnique({
                  where: { id: candidate.resourceId }
                })
                if (video?.userId === current.userId) {
                  providerId ??= video.uploadId
                  assetId ??= video.assetId
                }
              }
            }
            return update(tx, candidate, {
              uploadProviderId: providerId,
              uploadAssetId: assetId,
              uploadNextObservationAt: new Date(now.getTime() + 300000)
            })
          }
        )
        if (!claimed) return
        const evidence = await observe(identity(claimed)).catch(
          (): UploadObservation => ({})
        )
        phase = 'record_observation'
        await withUploadUserLock(media, candidate.userId, async (tx, now) => {
          const current = await read(tx, candidate, true)
          if (
            !current ||
            current.uploadTerminal ||
            current.userId !== claimed.userId ||
            JSON.stringify(identity(current)) !==
              JSON.stringify(identity(claimed)) ||
            ('payloadHash' in current &&
              (!('payloadHash' in claimed) ||
                current.payloadHash !== claimed.payloadHash ||
                current.journeyId !== claimed.journeyId)) ||
            ('mcpUpload' in current &&
              (!('mcpUpload' in claimed) ||
                JSON.stringify(current.mcpUpload) !==
                  JSON.stringify(claimed.mcpUpload))) ||
            current.uploadNextObservationAt?.getTime() !==
              claimed.uploadNextObservationAt?.getTime()
          )
            return
          await update(tx, candidate, {
            ...(evidence.assetId ? { uploadAssetId: evidence.assetId } : {}),
            ...(evidence.terminal ? { uploadTerminal: evidence.terminal } : {}),
            uploadObservedAt: now,
            uploadNextObservationAt: new Date(now.getTime() + 60000)
          })
          if ('mcpUpload' in current)
            await retainAllocatedUploadObservation(
              tx,
              {
                id: current.id,
                kind: current.kind,
                userId: current.userId,
                teamId: current.teamId,
                mcpUpload: current.mcpUpload,
                uploadProviderId: current.uploadProviderId,
                uploadAssetId: current.uploadAssetId
              },
              evidence,
              now
            )
        })
      })().catch(() => {
        logger.error({ event: 'mcp_media_upload_reconciliation_failed', phase })
      })
    }
  }
  return {
    recover() {
      running ??= recover().finally(() => {
        running = undefined
      })
      return running
    }
  }
}
