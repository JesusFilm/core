import type { MuxVideo } from '@core/prisma/media/client'

import type {
  LegacyUploadSource,
  UploadObservation
} from './mcpMediaUploadEvidence'

export function muxUploadOutcome(
  status: string
): UploadObservation['terminal'] {
  if (status === 'errored' || status === 'cancelled' || status === 'timed_out')
    return `mux_upload:${status}`
}

export function muxAssetOutcome(status: string): UploadObservation['terminal'] {
  if (status === 'ready' || status === 'errored') return `mux_asset:${status}`
}

export function muxVideoUploadSource(video: MuxVideo): LegacyUploadSource {
  return {
    id: video.id,
    kind: 'video_upload',
    userId: video.userId,
    teamId: video.teamId,
    mcpUpload: video.mcpUpload,
    uploadProviderId: video.uploadId,
    uploadAssetId: video.assetId
  }
}
