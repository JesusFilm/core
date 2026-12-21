import { z } from 'zod'

import { type MediaStart } from './mediaJobContract'
import { type ReadRequest, readRequest } from './readContract'

export const mediaUploadTransport = z
  .object({
    credential: z.string().max(32768),
    permitId: z.string().uuid(),
    request: readRequest,
    stage: z.enum(['read', 'output'])
  })
  .strict()

export function mediaUploadKind(
  request: ReadRequest
): MediaStart['kind'] | undefined {
  if (request.tool === 'journey_media_report_failure') return 'image_upload'
  if ('kind' in request.input) return request.input.kind
}

export function isFileUpload(request: ReadRequest): boolean {
  return (
    (request.tool === 'journey_media_start' &&
      request.input.kind !== 'image_generation') ||
    request.tool === 'journey_media_report_failure' ||
    (request.tool === 'journey_media_status' &&
      request.input.kind !== undefined)
  )
}

/** The restricted transport accepts MCP inputs, never caller-supplied GraphQL. */
export function mediaUploadOperation(request: ReadRequest) {
  if (
    request.tool === 'journey_media_start' &&
    request.input.kind !== 'image_generation'
  ) {
    if (!request.input.file) throw new Error('VALIDATION_FAILED')
    return request.input.kind === 'image_upload'
      ? {
          field: 'createCloudflareUploadByFile',
          query:
            'mutation McpImageUpload($journeyId: ID!) { createCloudflareUploadByFile(journeyId: $journeyId) { id uploadUrl } }',
          variables: { journeyId: request.input.journeyId }
        }
      : {
          field: 'createMuxVideoUploadByFile',
          query:
            'mutation McpVideoUpload($journeyId: ID!, $name: String!) { createMuxVideoUploadByFile(journeyId: $journeyId, name: $name, userGenerated: true, downloadable: false, maxResolution: fhd) { id uploadUrl } }',
          variables: {
            journeyId: request.input.journeyId,
            name: request.input.file.name
          }
        }
  }
  if (request.tool === 'journey_media_report_failure')
    return {
      field: 'reportCloudflareUploadFailure',
      query:
        'mutation McpImageReportFailure($id: ID!, $httpStatus: Int!) { reportCloudflareUploadFailure(id: $id, httpStatus: $httpStatus) }',
      variables: {
        id: request.input.jobId,
        httpStatus: request.input.httpStatus
      }
    }
  if (request.tool === 'journey_media_status' && request.input.kind) {
    return request.input.kind === 'image_upload'
      ? {
          field: 'cloudflareUploadComplete',
          query:
            'mutation McpImageComplete($id: ID!) { cloudflareUploadComplete(id: $id) }',
          variables: { id: request.input.jobId }
        }
      : {
          field: 'getMyMuxVideo',
          query:
            'query McpVideoStatus($id: ID!) { getMyMuxVideo(id: $id, userGenerated: true) { id readyToStream playbackId duration } }',
          variables: { id: request.input.jobId }
        }
  }
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}

export const imageUploadFailure = z
  .object({
    source: z.literal('client_reported'),
    reason: z.enum(['UNSUPPORTED_IMAGE']),
    httpStatus: z.literal(415)
  })
  .strict()
export const imageUploadFailureMessage =
  'Cloudflare rejected the file as an unsupported image (415).'
