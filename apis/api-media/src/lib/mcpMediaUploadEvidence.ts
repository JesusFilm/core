import { AsyncLocalStorage } from 'node:async_hooks'

import { z } from 'zod'

import {
  type McpMediaAllocation,
  type McpMediaLegacyUpload,
  type Prisma,
  type PrismaClient,
  mediaTransactionScope
} from '@core/prisma/media/client'

const uploadBinding = z.object({
  connectionId: z.string(),
  journeyId: z.string(),
  payloadHash: z.string()
})

function matchesUploadBinding(current: unknown, source: unknown) {
  const currentBinding = uploadBinding.safeParse(current)
  const sourceBinding = uploadBinding.safeParse(source)
  return (
    currentBinding.success &&
    sourceBinding.success &&
    currentBinding.data.connectionId === sourceBinding.data.connectionId &&
    currentBinding.data.journeyId === sourceBinding.data.journeyId &&
    currentBinding.data.payloadHash === sourceBinding.data.payloadHash
  )
}

export type UploadIdentity = Pick<
  McpMediaAllocation,
  'kind' | 'resourceId' | 'uploadProviderId' | 'uploadAssetId'
>
export interface UploadObservation {
  terminal?:
    | 'cloudflare:ready'
    | 'mux_upload:errored'
    | 'mux_upload:cancelled'
    | 'mux_upload:timed_out'
    | 'mux_asset:ready'
    | 'mux_asset:errored'
    | 'mux_asset:deleted'
  assetId?: string
}

export function uploadReservationId(resourceId: string) {
  return `upload-reservation:${resourceId}`
}

export async function withUploadUserLock<T>(
  media: PrismaClient,
  userId: string,
  operation: (tx: Prisma.TransactionClient, now: Date) => Promise<T>
): Promise<T> {
  return media.$transaction(async (tx) => {
    await tx.mcpMediaUser.createMany({ data: { userId }, skipDuplicates: true })
    await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${userId} FOR UPDATE`
    const [{ now }] = await tx.$queryRaw<
      Array<{ now: Date }>
    >`SELECT clock_timestamp() AS now`
    return operation(tx, now)
  })
}

export type LegacyUploadSource = Pick<
  McpMediaLegacyUpload,
  'id' | 'kind' | 'userId' | 'teamId' | 'mcpUpload'
> & { uploadProviderId?: string | null; uploadAssetId?: string | null }

export async function retainLegacyUpload(
  tx: Prisma.TransactionClient,
  source: LegacyUploadSource
) {
  if (source.mcpUpload === null) throw new Error('Missing upload binding')
  await tx.mcpMediaLegacyUpload.createMany({
    data: { ...source, mcpUpload: source.mcpUpload },
    skipDuplicates: true
  })
  const current = await tx.mcpMediaLegacyUpload.findUniqueOrThrow({
    where: { kind_id: { kind: source.kind, id: source.id } }
  })
  if (current.userId !== source.userId) throw new Error('Upload owner changed')
  return current
}

const rollbackObservations = new AsyncLocalStorage<
  Array<{ source: LegacyUploadSource; observation: UploadObservation }>
>()

/** Retain confirmed provider effects after the owning source transaction rolls back. */
export async function withUploadObservationRecovery<T>(
  media: PrismaClient,
  operation: () => Promise<T>
): Promise<T> {
  const observations: Array<{
    source: LegacyUploadSource
    observation: UploadObservation
  }> = []
  try {
    return await rollbackObservations.run(observations, operation)
  } catch (error) {
    for (const { source, observation } of observations)
      await retainUploadObservation(media, source, observation)
    throw error
  }
}

function observationData(observation: UploadObservation, now: Date) {
  return {
    ...(observation.assetId ? { uploadAssetId: observation.assetId } : {}),
    ...(observation.terminal ? { uploadTerminal: observation.terminal } : {}),
    uploadObservedAt: now
  }
}

export async function retainAllocatedUploadObservation(
  tx: Prisma.TransactionClient,
  source: LegacyUploadSource,
  observation: UploadObservation,
  now: Date
) {
  const allocations = await tx.mcpMediaAllocation.findMany({
    where: { userId: source.userId, kind: source.kind, resourceId: source.id }
  })
  for (const allocation of allocations) {
    if (
      !matchesUploadBinding(allocation, source.mcpUpload) ||
      allocation.uploadTerminal ||
      (allocation.uploadProviderId &&
        allocation.uploadProviderId !== source.uploadProviderId) ||
      (allocation.uploadAssetId &&
        observation.assetId &&
        allocation.uploadAssetId !== observation.assetId)
    )
      continue
    await tx.mcpMediaAllocation.update({
      where: {
        connectionId_key: {
          connectionId: allocation.connectionId,
          key: allocation.key
        }
      },
      data: {
        ...observationData(observation, now),
        ...(source.uploadProviderId
          ? { uploadProviderId: source.uploadProviderId }
          : {})
      }
    })
  }
  return allocations.length > 0
}

/** Persist authenticated observations before ordinary asset cleanup can discard them. */
export async function retainUploadObservation(
  media: PrismaClient,
  source: LegacyUploadSource,
  observation: UploadObservation
) {
  if (observation.terminal === 'mux_asset:deleted')
    rollbackObservations.getStore()?.push({ source, observation })
  const retain = () =>
    withUploadUserLock(media, source.userId, async (tx, now) => {
      const allocated = await retainAllocatedUploadObservation(
        tx,
        source,
        observation,
        now
      )
      if (allocated) return
      const data = observationData(observation, now)
      const current = await retainLegacyUpload(tx, source)
      if (
        !matchesUploadBinding(current.mcpUpload, source.mcpUpload) ||
        current.uploadTerminal ||
        (current.uploadProviderId &&
          current.uploadProviderId !== source.uploadProviderId) ||
        (current.uploadAssetId &&
          observation.assetId &&
          current.uploadAssetId !== observation.assetId)
      )
        return
      await tx.mcpMediaLegacyUpload.update({
        where: { kind_id: { kind: source.kind, id: source.id } },
        data: {
          ...data,
          ...(source.uploadProviderId
            ? { uploadProviderId: source.uploadProviderId }
            : {})
        }
      })
    })
  try {
    return await retain()
  } catch (error) {
    if (
      observation.terminal !== 'mux_asset:deleted' ||
      mediaTransactionScope.getStore()
    )
      throw error
    return retain()
  }
}

/** Only a callback that can no longer run establishes this non-provider outcome. */
export async function retainUndispatchedUpload(
  media: PrismaClient,
  claim: Pick<
    McpMediaAllocation,
    'connectionId' | 'key' | 'userId' | 'kind' | 'resourceId' | 'payloadHash'
  >
) {
  await withUploadUserLock(media, claim.userId, async (tx, now) => {
    const current = await tx.mcpMediaAllocation.findUnique({
      where: {
        connectionId_key: { connectionId: claim.connectionId, key: claim.key }
      }
    })
    if (
      !current ||
      current.uploadTerminal ||
      current.userId !== claim.userId ||
      current.kind !== claim.kind ||
      current.resourceId !== claim.resourceId ||
      current.payloadHash !== claim.payloadHash
    )
      return
    await tx.mcpMediaAllocation.update({
      where: {
        connectionId_key: {
          connectionId: current.connectionId,
          key: current.key
        }
      },
      data: { uploadTerminal: 'executor:undispatched', uploadObservedAt: now }
    })
  })
}
