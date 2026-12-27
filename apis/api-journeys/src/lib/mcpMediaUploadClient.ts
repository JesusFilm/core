import { z } from 'zod'

import { mediaJobId } from '@core/yoga/mcp/mediaJobContract'
import {
  imageUploadFailureMessage,
  mediaUploadKind,
  mediaUploadOperation
} from '@core/yoga/mcp/mediaUploadContract'
import {
  type ReadRequest,
  postJson,
  readFailure
} from '@core/yoga/mcp/readContract'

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
                .object({
                  code: z.string().optional(),
                  reason: z.string().optional(),
                  httpStatus: z.number().int().optional()
                })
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
  if (!('journeyId' in request.input))
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const kind = mediaUploadKind(request)
  if (!kind) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const base = {
    contractVersion: '1',
    kind: 'media_upload',
    mediaKind: kind,
    journeyId: request.input.journeyId
  }
  if (response.errors?.length) {
    if (
      request.tool === 'journey_media_start' &&
      response.errors.every(
        (error) =>
          ['IDEMPOTENCY_KEY_REUSED', 'LIMIT_EXCEEDED'].includes(
            error.extensions?.code ?? ''
          ) && error.extensions?.code === response.errors?.[0].extensions?.code
      )
    )
      return readFailure.parse({
        contractVersion: '1',
        kind: 'read_failure',
        code: response.errors[0].extensions?.code
      })
    if (
      (request.tool === 'journey_media_status' ||
        request.tool === 'journey_media_report_failure') &&
      response.errors.every(
        (error) => error.extensions?.code === 'MEDIA_UPLOAD_FAILED'
      )
    )
      return {
        ...base,
        jobId: request.input.jobId,
        state: 'failed',
        failure:
          kind === 'image_upload' &&
          response.errors.every(
            (error) =>
              error.extensions?.reason === 'UNSUPPORTED_IMAGE' &&
              error.extensions.httpStatus === 415
          )
            ? {
                reason: 'UNSUPPORTED_IMAGE',
                httpStatus: 415,
                message: imageUploadFailureMessage
              }
            : {
                reason: 'PROVIDER_REJECTED',
                message: 'The media provider could not process this upload.'
              },
        recovery:
          'Retry with a valid file and a new journey_media_start allocation and idempotency key.'
      }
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
      ...(kind === 'image_upload'
        ? {
            transferFailure: {
              tool: 'journey_media_report_failure',
              input: {
                journeyId: request.input.journeyId,
                jobId: asset.id,
                httpStatus: 415
              },
              guidance:
                'If this direct upload returns HTTP 415, report it immediately and stop polling this rejected attempt. Retry with a valid image and a new allocation. Do not report timeouts, unavailable responses or other statuses.'
            }
          }
        : {}),
      attachment:
        'Transfer directly, then poll journey_media_status with this jobId and mediaKind as kind. Attach only the ready asset through a separate current-revision journey_edit.'
    }
  }
  if (
    request.tool !== 'journey_media_status' &&
    request.tool !== 'journey_media_report_failure'
  )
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
