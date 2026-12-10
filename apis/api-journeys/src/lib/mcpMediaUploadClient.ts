import { z } from 'zod'

import { mediaJobId } from '@core/yoga/mcp/mediaJobContract'
import { mediaUploadOperation } from '@core/yoga/mcp/mediaUploadContract'
import { type ReadRequest, postJson } from '@core/yoga/mcp/readContract'

/** All file allocation and completion goes through Gateway federation. The
 * existing media-jobs endpoint remains only for requested image generation. */
export async function uploadMediaRequest(
  gatewayUrl: string,
  credential: string,
  permitId: string,
  request: ReadRequest,
  stage: 'read' | 'output'
) {
  const operation = mediaUploadOperation(request)
  const response = z
    .object({
      data: z.record(z.string(), z.unknown()).nullish(),
      errors: z
        .array(
          z
            .object({
              extensions: z
                .object({ code: z.string().optional() })
                .passthrough()
                .optional()
            })
            .passthrough()
        )
        .optional()
    })
    .parse(
      await postJson(
        new URL('/mcp/media', gatewayUrl).href,
        { request, permitId, stage },
        `MCP ${credential}`,
        15000
      )
    )
  if (!('kind' in request.input)) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const kind = request.input.kind
  const base = {
    contractVersion: '1',
    kind: 'media_upload',
    mediaKind: kind,
    journeyId: request.input.journeyId
  }
  if (response.errors?.length) {
    if (
      request.tool === 'journey_media_status' &&
      response.errors.every(
        (error) => error.extensions?.code === 'MEDIA_UPLOAD_FAILED'
      )
    )
      return { ...base, jobId: request.input.jobId, state: 'failed' }
    throw new Error('DEPENDENCY_UNAVAILABLE')
  }
  const result = response.data?.[operation.field]
  if (request.tool === 'journey_media_start') {
    const asset = z.object({ id: mediaJobId, uploadUrl: z.url() }).parse(result)
    const url = new URL(asset.uploadUrl)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      (kind === 'image_upload'
        ? url.hostname !== 'upload.imagedelivery.net'
        : url.hostname !== 'storage.googleapis.com' &&
          !url.hostname.endsWith('.mux.com'))
    )
      throw new Error('DEPENDENCY_UNAVAILABLE')
    return {
      ...base,
      jobId: asset.id,
      state: 'provider_allocated',
      upload: {
        provider: kind === 'image_upload' ? 'cloudflare-images' : 'mux',
        url: asset.uploadUrl,
        method: kind === 'image_upload' ? 'POST' : 'PUT',
        encoding:
          kind === 'image_upload'
            ? 'multipart/form-data'
            : 'application/octet-stream'
      },
      attachment:
        'Transfer directly, then poll journey_media_status with this jobId and mediaKind as kind. Attach only the ready asset through a separate current-revision journey_edit.'
    }
  }
  if (request.tool !== 'journey_media_status')
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const ready =
    kind === 'image_upload'
      ? z.boolean().parse(result)
      : (() => {
          const video = z
            .object({
              id: z.literal(request.input.jobId),
              readyToStream: z.boolean(),
              playbackId: z.string().nullable(),
              duration: z.number()
            })
            .parse(result)
          return (
            video.readyToStream && !!video.playbackId && video.duration >= 3
          )
        })()
  return {
    ...base,
    jobId: request.input.jobId,
    state: ready ? 'ready' : 'processing',
    ...(ready
      ? {
          asset:
            kind === 'image_upload'
              ? { source: 'upload', jobId: request.input.jobId }
              : { source: 'mux', videoId: request.input.jobId },
          attachment: 'Separate current-revision journey_edit required.'
        }
      : {})
  }
}
