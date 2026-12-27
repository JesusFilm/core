import type { Asset, Upload } from '@mux/mux-node/resources/video'

import { type MuxVideo, prisma } from '@core/prisma/media/client'

import { retainUploadObservation } from './mcpMediaUploadEvidence'

export async function retainMuxUploadStatus(video: MuxVideo, upload: Upload) {
  if (!video.mcpUpload || upload.id !== video.uploadId) return
  const terminal =
    upload.status === 'errored' ||
    upload.status === 'cancelled' ||
    upload.status === 'timed_out'
      ? (`mux_upload:${upload.status}` as const)
      : undefined
  await retainUploadObservation(
    prisma,
    {
      id: video.id,
      kind: 'video_upload',
      userId: video.userId,
      teamId: video.teamId,
      mcpUpload: video.mcpUpload,
      uploadProviderId: video.uploadId,
      uploadAssetId: video.assetId
    },
    {
      ...(upload.asset_id ? { assetId: upload.asset_id } : {}),
      ...(terminal ? { terminal } : {})
    }
  )
}

export async function retainMuxAssetStatus(video: MuxVideo, asset: Asset) {
  if (!video.mcpUpload || asset.id !== video.assetId) return
  const terminal =
    asset.status === 'ready' || asset.status === 'errored'
      ? (`mux_asset:${asset.status}` as const)
      : undefined
  await retainUploadObservation(
    prisma,
    {
      id: video.id,
      kind: 'video_upload',
      userId: video.userId,
      teamId: video.teamId,
      mcpUpload: video.mcpUpload,
      uploadProviderId: video.uploadId,
      uploadAssetId: video.assetId
    },
    { assetId: asset.id, ...(terminal ? { terminal } : {}) }
  )
}
