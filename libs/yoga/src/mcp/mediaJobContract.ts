import { z } from 'zod'

import {
  type MediaAvailability,
  mediaAvailability
} from './mediaAvailabilityContract'

export const imageByteLimit = 10_000_000
export const videoByteLimit = 1_000_000_000
export const mediaFile = z
  .object({
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(
        // eslint-disable-next-line no-control-regex -- Upload filenames must reject ASCII control characters.
        /^[^/\\\u0000-\u001f]+\.([pP][nN][gG]|[jJ][pP][eE]?[gG]|[wW][eE][bB][pP]|[gG][iI][fF]|[sS][vV][gG]|[hH][eE][iI][cCfF]|[mM][pP]4|[mM][oO][vV])$/
      ),
    mime: z.enum([
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/svg+xml',
      'image/heic',
      'image/heif',
      'video/mp4',
      'video/quicktime'
    ]),
    size: z.number().int().positive().max(videoByteLimit),
    sha256: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
  .refine((file) => {
    const extension = file.name.split('.').pop()!.toLowerCase()
    const extensions: Record<string, string[]> = {
      'image/png': ['png'],
      'image/jpeg': ['jpg', 'jpeg'],
      'image/webp': ['webp'],
      'image/gif': ['gif'],
      'image/svg+xml': ['svg'],
      'image/heic': ['heic'],
      'image/heif': ['heif'],
      'video/mp4': ['mp4'],
      'video/quicktime': ['mov']
    }
    return (
      (file.mime.startsWith('video/')
        ? extensions[file.mime].includes(extension)
        : ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'heif'].includes(
            extension
          )) &&
      (file.mime.startsWith('video/') || file.size <= imageByteLimit)
    )
  })
const journeyId = z.string().min(1).max(200)
const uploadInput = z
  .object({
    journeyId,
    idempotencyKey: z.string().min(1).max(200)
  })
  .strict()
const imageUploadInput = uploadInput.extend({
  kind: z.literal('image_upload'),
  file: mediaFile.safeExtend({
    name: mediaFile.shape.name.regex(
      /\.([pP][nN][gG]|[jJ][pP][eE]?[gG]|[wW][eE][bB][pP]|[gG][iI][fF]|[sS][vV][gG]|[hH][eE][iI][cCfF])$/
    ),
    mime: mediaFile.shape.mime.exclude(['video/mp4', 'video/quicktime']),
    size: z.number().int().positive().max(imageByteLimit)
  })
})
const videoUploadInput = uploadInput.extend({
  kind: z.literal('video_upload'),
  file: z.discriminatedUnion('mime', [
    mediaFile.safeExtend({
      name: mediaFile.shape.name.regex(/\.[mM][pP]4$/),
      mime: z.literal('video/mp4')
    }),
    mediaFile.safeExtend({
      name: mediaFile.shape.name.regex(/\.[mM][oO][vV]$/),
      mime: z.literal('video/quicktime')
    })
  ])
})
export const imageGenerationInput = z
  .object({
    journeyId,
    idempotencyKey: z.string().min(1).max(200),
    kind: z.literal('image_generation'),
    prompt: z
      .string()
      .min(1)
      .max(2048)
      .refine((value) => value.trim().length > 0)
  })
  .strict()
export const mediaStartInput = z.discriminatedUnion('kind', [
  imageUploadInput,
  videoUploadInput,
  imageGenerationInput
])
export type MediaStart = z.infer<typeof mediaStartInput>
export const generationWindowMs = 24 * 60 * 60 * 1000
export const generationDispatchLimit = 10
// Retained MCP tool handles identify generation jobs, ordinary Mux records or
// Images records whose custom provider ID must not be a bare UUID.
export const mediaJobId = z.union([
  z.string().uuid(),
  z
    .string()
    .regex(
      /^mcp-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
])
export const mediaJobInput = z
  .object({
    journeyId,
    jobId: mediaJobId,
    kind: z.enum(['image_upload', 'video_upload']).optional(),
    resume: z.boolean().optional()
  })
  .strict()
export function mediaStatusInput(media: MediaAvailability) {
  const kinds = (['image_upload', 'video_upload'] as const).filter((kind) =>
    kind === 'image_upload' ? media.imageUploads : media.videoUploads
  )
  const upload = mediaJobInput.omit({ resume: true }).extend({
    kind: z.enum(kinds)
  })
  if (!media.imageGeneration) return kinds.length ? upload : z.never()
  const generation = mediaJobInput.omit({ kind: true })
  return kinds.length ? z.union([upload, generation]) : generation
}

export const mediaStatusValidationFailure = z.object({
  error: z.literal('VALIDATION_FAILED'),
  mediaStatusAvailability: mediaAvailability
})

export class MediaStatusValidationError extends Error {
  constructor(readonly mediaStatusAvailability: MediaAvailability) {
    super('VALIDATION_FAILED')
  }
}

export const mediaReportFailureInput = z
  .object({ journeyId, jobId: mediaJobId, httpStatus: z.literal(415) })
  .strict()
export const mediaCancelInput = mediaJobInput
  .omit({ resume: true, kind: true })
  .extend({ idempotencyKey: z.string().min(1).max(200) })
  .strict()
export const mediaJobState = z.enum([
  'waiting_for_file',
  'transferring',
  'validating',
  'dispatch_pending',
  'provider_allocated',
  'processing',
  'reconciling',
  'ready',
  'cancel_requested',
  'cancelled',
  'failed',
  'transfer_expired'
])
export type MediaFile = z.infer<typeof mediaFile>
export const mediaJobTools = [
  'journey_media_start',
  'journey_media_status',
  'journey_media_report_failure',
  'journey_media_cancel'
] as const

export type MediaJobState = z.infer<typeof mediaJobState>
