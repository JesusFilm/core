import { createHash, randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { Prisma } from '@core/prisma/media/client'
import {
  type MediaStart,
  mediaStartInput
} from '@core/yoga/mcp/mediaJobContract'
import { fingerprint } from '@core/yoga/mcp/readContract'

interface AllocationOwner {
  userId: string
  connectionId: string
  journeyId: string
  teamId?: string
}

export function mcpUploadIdentity(connectionId: string, key: string) {
  const digest = createHash('sha256')
    .update(JSON.stringify([connectionId, key]))
    .digest('hex')
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`
}

function denied(): never {
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}

/** Reserve within the transaction that creates the ordinary asset or job.
 * Existing records are adopted without changing their IDs or payload hashes.
 * The claim survives asset deletion and never permits a second allocation.
 */
export async function reserveMediaAllocation(
  tx: Prisma.TransactionClient,
  owner: AllocationOwner,
  input: Omit<MediaStart, 'journeyId'>,
  allowCreate = true
) {
  const key = { connectionId: owner.connectionId, key: input.idempotencyKey }
  await tx.mcpMediaUser.createMany({
    data: { userId: owner.userId },
    skipDuplicates: true
  })
  await tx.$queryRaw`SELECT "userId" FROM "McpMediaUser" WHERE "userId" = ${owner.userId} FOR UPDATE`
  const uuid = mcpUploadIdentity(owner.connectionId, input.idempotencyKey)
  const canonical = mediaStartInput.parse({
    ...input,
    journeyId: owner.journeyId
  })
  const { journeyId: _journeyId, ...canonicalInput } = canonical
  const payloadHash = fingerprint(canonical)
  const resourceId =
    input.kind === 'image_generation'
      ? randomUUID()
      : input.kind === 'image_upload'
        ? `mcp-${uuid}`
        : uuid
  const insert = (
    id: string,
    providerId?: string | null,
    assetId?: string | null,
    evidence?: Pick<
      Prisma.McpMediaLegacyUploadCreateManyInput,
      'uploadTerminal' | 'uploadObservedAt' | 'uploadNextObservationAt'
    >
  ) =>
    tx.mcpMediaAllocation.createMany({
      data: {
        ...key,
        userId: owner.userId,
        journeyId: owner.journeyId,
        kind: input.kind,
        payloadHash,
        resourceId: id,
        ...evidence,
        ...(input.kind === 'image_upload'
          ? { uploadProviderId: id }
          : {
              ...(providerId ? { uploadProviderId: providerId } : {}),
              ...(assetId ? { uploadAssetId: assetId } : {})
            })
      },
      skipDuplicates: true
    })
  const allocation = await tx.mcpMediaAllocation.findUnique({
    where: { connectionId_key: key }
  })
  if (allocation && allocation.userId !== owner.userId) denied()
  const matches =
    allocation?.journeyId === owner.journeyId &&
    allocation.kind === input.kind &&
    allocation.payloadHash === payloadHash
  if (allocation && matches)
    return { id: allocation.resourceId, created: false }

  const image =
    (await tx.cloudflareImage.findUnique({
      where: { id: `mcp-${uuid}` }
    })) ??
    (await tx.mcpMediaLegacyUpload.findUnique({
      where: { kind_id: { kind: 'image_upload', id: `mcp-${uuid}` } }
    }))
  const video =
    (await tx.muxVideo.findUnique({ where: { id: uuid } })) ??
    (await tx.mcpMediaLegacyUpload.findUnique({
      where: { kind_id: { kind: 'video_upload', id: uuid } }
    }))
  const job = await tx.mcpMediaJob.findUnique({
    where: { connectionId_key: key }
  })
  const cancellation = await tx.mcpMediaCancellation.findUnique({
    where: { connectionId_key: key }
  })
  const priorUpload =
    input.kind === 'image_upload'
      ? image
      : input.kind === 'video_upload'
        ? video
        : null
  const prior = priorUpload ?? (input.kind === 'image_generation' ? job : null)
  if (prior) {
    if (prior.userId !== owner.userId) denied()
    if (priorUpload) {
      const binding = z
        .object({
          connectionId: z.string(),
          journeyId: z.string(),
          payloadHash: z.string()
        })
        .safeParse(priorUpload.mcpUpload)
      if (!binding.success || binding.data.connectionId !== owner.connectionId)
        denied()
      if (
        binding.data.journeyId === owner.journeyId &&
        owner.teamId &&
        priorUpload.teamId !== null &&
        priorUpload.teamId !== owner.teamId
      )
        denied()
      if (
        binding.data.journeyId !== owner.journeyId ||
        binding.data.payloadHash !== fingerprint(canonical)
      )
        throw new Error('IDEMPOTENCY_KEY_REUSED')
    } else if (
      job?.journeyId !== owner.journeyId ||
      job.kind !== input.kind ||
      (job.payloadHash !== fingerprint([owner.journeyId, canonicalInput]) &&
        job.payloadHash !== fingerprint([owner.journeyId, input]))
    )
      throw new Error('IDEMPOTENCY_KEY_REUSED')
    const legacyEvidence = priorUpload
      ? await tx.mcpMediaLegacyUpload.findUnique({
          where: { kind_id: { kind: input.kind, id: prior.id } }
        })
      : null
    if (legacyEvidence) {
      const binding = z
        .object({
          connectionId: z.string(),
          journeyId: z.string(),
          payloadHash: z.string()
        })
        .safeParse(legacyEvidence.mcpUpload)
      if (
        legacyEvidence.userId !== owner.userId ||
        !binding.success ||
        binding.data.connectionId !== owner.connectionId ||
        binding.data.journeyId !== owner.journeyId ||
        binding.data.payloadHash !== payloadHash
      )
        denied()
    }
    if (!allocation)
      await insert(
        prior.id,
        legacyEvidence?.uploadProviderId ??
          (priorUpload && 'uploadId' in priorUpload
            ? priorUpload.uploadId
            : undefined),
        legacyEvidence?.uploadAssetId ??
          (priorUpload && 'assetId' in priorUpload
            ? priorUpload.assetId
            : undefined),
        legacyEvidence
          ? {
              uploadTerminal: legacyEvidence.uploadTerminal,
              uploadObservedAt: legacyEvidence.uploadObservedAt,
              uploadNextObservationAt: legacyEvidence.uploadNextObservationAt
            }
          : undefined
      )
    return { id: prior.id, created: false }
  }
  if (allocation || image || video || job || cancellation)
    throw new Error('IDEMPOTENCY_KEY_REUSED')
  if (!allowCreate) denied()
  if (input.kind !== 'image_generation') {
    const active = await tx.$queryRaw<
      Array<{ count: number }>
    >`SELECT COUNT(*)::int AS count FROM (
      SELECT "resourceId" AS id, kind FROM "McpMediaAllocation"
        WHERE "userId" = ${owner.userId}
        AND kind IN ('image_upload', 'video_upload') AND "uploadTerminal" IS NULL
      UNION
      SELECT id, 'image_upload' FROM "CloudflareImage" image
        WHERE "userId" = ${owner.userId} AND "mcpUpload" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation."resourceId" = image.id AND allocation.kind = 'image_upload')
        AND NOT EXISTS (SELECT 1 FROM "McpMediaLegacyUpload" legacy
          WHERE legacy.id = image.id AND legacy.kind = 'image_upload' AND legacy."uploadTerminal" IS NOT NULL)
      UNION
      SELECT id, 'video_upload' FROM "MuxVideo" video
        WHERE "userId" = ${owner.userId} AND "mcpUpload" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation."resourceId" = video.id AND allocation.kind = 'video_upload')
        AND NOT EXISTS (SELECT 1 FROM "McpMediaLegacyUpload" legacy
          WHERE legacy.id = video.id AND legacy.kind = 'video_upload' AND legacy."uploadTerminal" IS NOT NULL)
      UNION
      SELECT id, kind FROM "McpMediaLegacyUpload" legacy
        WHERE "userId" = ${owner.userId} AND "uploadTerminal" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "McpMediaAllocation" allocation
          WHERE allocation."resourceId" = legacy.id AND allocation.kind = legacy.kind)
      LIMIT 2
    ) active_file_uploads`
    if (active[0].count >= 2) throw new Error('LIMIT_EXCEEDED')
  }
  const inserted = await insert(resourceId)
  if (!inserted.count) {
    const current = await tx.mcpMediaAllocation.findUniqueOrThrow({
      where: { connectionId_key: key }
    })
    if (current.userId !== owner.userId) denied()
    if (
      current.journeyId !== owner.journeyId ||
      current.kind !== input.kind ||
      current.payloadHash !== payloadHash
    )
      throw new Error('IDEMPOTENCY_KEY_REUSED')
    return { id: current.resourceId, created: false }
  }
  return { id: resourceId, created: true }
}
