import { GraphQLError } from 'graphql'

import { Prisma, prisma } from '@core/prisma/media/client'
import {
  imageUploadFailure,
  imageUploadFailureMessage
} from '@core/yoga/mcp/mediaUploadContract'

import { cloudflareUploadProvider } from './mcpImageProvider'
import { type McpUploadContext, uploadBindingMatches } from './mcpMediaUpload'
import { retainUploadObservation } from './mcpMediaUploadEvidence'

function uploadStatusUnavailable(): GraphQLError {
  return new GraphQLError('Upload status unavailable', {
    extensions: { code: 'DEPENDENCY_UNAVAILABLE' }
  })
}

export async function mcpImageUploadComplete(
  context: McpUploadContext,
  id: string,
  httpStatus?: number
): Promise<boolean> {
  if (
    httpStatus !== undefined &&
    (httpStatus !== 415 ||
      context.input.tool !== 'journey_media_report_failure' ||
      context.input.input.jobId !== id ||
      context.input.input.httpStatus !== httpStatus)
  )
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  await context.check()
  let image = await prisma.cloudflareImage.findUniqueOrThrow({
    where: { id, userId: context.userId }
  })
  if (
    (image.teamId !== null && image.teamId !== context.teamId) ||
    !uploadBindingMatches(image.mcpUpload, context)
  )
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const provider = cloudflareUploadProvider(process.env)
  const status = await provider.status(id)
  const retainReadiness = () =>
    retainUploadObservation(
      prisma,
      {
        id: image.id,
        kind: 'image_upload',
        userId: image.userId,
        teamId: image.teamId,
        mcpUpload: image.mcpUpload!,
        uploadProviderId: id
      },
      { terminal: 'cloudflare:ready' }
    )
  if (status === 'ready') {
    await retainReadiness()
    await context.check()
    return true
  }
  if (status === 'unknown') throw uploadStatusUnavailable()
  const metadata = image.mcpUpload as Prisma.JsonObject
  if (
    httpStatus !== undefined &&
    !image.uploaded &&
    !imageUploadFailure.safeParse(metadata.failure).success
  ) {
    if (context.stage !== 'read') throw uploadStatusUnavailable()
    await context.check()
    await prisma.cloudflareImage.updateMany({
      where: {
        id,
        userId: context.userId,
        uploaded: false,
        mcpUpload: { equals: image.mcpUpload! }
      },
      data: {
        mcpUpload: {
          ...metadata,
          failure: {
            source: 'client_reported',
            reason: 'UNSUPPORTED_IMAGE',
            httpStatus: 415
          }
        }
      }
    })
    image = await prisma.cloudflareImage.findUniqueOrThrow({
      where: { id, userId: context.userId }
    })
    const latestStatus = await provider.status(id)
    if (latestStatus === 'unknown') throw uploadStatusUnavailable()
    if (latestStatus === 'ready') {
      await retainReadiness()
      await context.check()
      return true
    }
  }
  await context.check()
  const failure = imageUploadFailure.safeParse(
    (image.mcpUpload as Prisma.JsonObject).failure
  )
  if (failure.success)
    throw new GraphQLError(imageUploadFailureMessage, {
      extensions: {
        code: 'MEDIA_UPLOAD_FAILED',
        reason: failure.data.reason,
        httpStatus: failure.data.httpStatus
      }
    })
  if (httpStatus !== undefined) throw uploadStatusUnavailable()
  return false
}
