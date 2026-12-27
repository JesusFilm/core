import type {
  McpMediaAllocation,
  Prisma,
  PrismaClient
} from '@core/prisma/media/client'

import { getUpload, getVideo } from '../schema/mux/video/service'

import { cloudflareUploadProvider } from './mcpImageProvider'

export interface UploadObservation {
  terminal?:
    | 'cloudflare:ready'
    | 'mux_upload:errored'
    | 'mux_upload:cancelled'
    | 'mux_upload:timed_out'
    | 'mux_asset:ready'
    | 'mux_asset:errored'
  assetId?: string
}
export type UploadObserver = (
  allocation: McpMediaAllocation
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

/** Leases only schedule observation. They never prove that provider work ended. */
export function createUploadLifecycle(
  media: PrismaClient,
  observe: UploadObserver
) {
  let running: Promise<void> | undefined
  async function locked<T>(
    allocation: McpMediaAllocation,
    operation: (
      tx: Prisma.TransactionClient,
      current: McpMediaAllocation,
      now: Date
    ) => Promise<T>
  ) {
    return media.$transaction(async (tx) => {
      await tx.mcpMediaUser.createMany({
        data: { userId: allocation.userId },
        skipDuplicates: true
      })
      await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${allocation.userId} FOR UPDATE`
      const current = await tx.mcpMediaAllocation.findUniqueOrThrow({
        where: {
          connectionId_key: {
            connectionId: allocation.connectionId,
            key: allocation.key
          }
        }
      })
      const [{ now }] = await tx.$queryRaw<
        Array<{ now: Date }>
      >`SELECT clock_timestamp() AS now`
      return operation(tx, current, now)
    })
  }
  async function recover() {
    const candidates = await media.mcpMediaAllocation.findMany({
      where: {
        kind: { in: ['image_upload', 'video_upload'] },
        uploadTerminal: null,
        OR: [
          { uploadNextObservationAt: null },
          { uploadNextObservationAt: { lte: new Date() } }
        ]
      },
      orderBy: [
        { uploadNextObservationAt: { sort: 'asc', nulls: 'first' } },
        { connectionId: 'asc' },
        { key: 'asc' }
      ],
      take: 10
    })
    for (const allocation of candidates) {
      await (async () => {
        const claimed = await locked(allocation, async (tx, current, now) => {
          if (
            current.uploadTerminal ||
            (current.uploadNextObservationAt &&
              current.uploadNextObservationAt > now)
          )
            return
          let providerId = current.uploadProviderId
          if (!providerId) {
            providerId =
              current.kind === 'image_upload'
                ? current.resourceId
                : ((
                    await tx.muxVideo.findUnique({
                      where: { id: current.resourceId }
                    })
                  )?.uploadId ?? null)
          }
          return tx.mcpMediaAllocation.update({
            where: {
              connectionId_key: {
                connectionId: current.connectionId,
                key: current.key
              }
            },
            data: {
              uploadProviderId: providerId,
              uploadNextObservationAt: new Date(now.getTime() + 300000)
            }
          })
        })
        if (!claimed) return
        const evidence = await observe(claimed).catch(
          (): UploadObservation => ({})
        )
        await locked(claimed, async (tx, current, now) => {
          if (
            current.uploadTerminal ||
            current.userId !== claimed.userId ||
            current.resourceId !== claimed.resourceId ||
            current.kind !== claimed.kind ||
            current.payloadHash !== claimed.payloadHash ||
            current.uploadProviderId !== claimed.uploadProviderId ||
            current.uploadAssetId !== claimed.uploadAssetId ||
            current.uploadNextObservationAt?.getTime() !==
              claimed.uploadNextObservationAt?.getTime()
          )
            return
          await tx.mcpMediaAllocation.update({
            where: {
              connectionId_key: {
                connectionId: current.connectionId,
                key: current.key
              }
            },
            data: {
              ...(evidence.assetId ? { uploadAssetId: evidence.assetId } : {}),
              ...(evidence.terminal
                ? { uploadTerminal: evidence.terminal }
                : {}),
              uploadObservedAt: now,
              uploadNextObservationAt: new Date(now.getTime() + 60000)
            }
          })
        })
      })().catch(() => undefined)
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
