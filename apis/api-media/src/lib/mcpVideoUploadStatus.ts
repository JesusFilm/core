import type { Asset, Upload } from '@mux/mux-node/resources/video'

import { type MuxVideo, prisma } from '@core/prisma/media/client'

import { retainUploadObservation } from './mcpMediaUploadEvidence'
import {
  muxAssetOutcome,
  muxUploadOutcome,
  muxVideoUploadSource
} from './mcpMuxUploadEvidence'

export async function retainMuxUploadStatus(video: MuxVideo, upload: Upload) {
  if (!video.mcpUpload || upload.id !== video.uploadId) return
  const terminal = muxUploadOutcome(upload.status)
  await retainUploadObservation(prisma, muxVideoUploadSource(video), {
    ...(upload.asset_id ? { assetId: upload.asset_id } : {}),
    ...(terminal ? { terminal } : {})
  })
}

export async function retainMuxAssetStatus(video: MuxVideo, asset: Asset) {
  if (!video.mcpUpload || asset.id !== video.assetId) return
  const terminal = muxAssetOutcome(asset.status)
  await retainUploadObservation(prisma, muxVideoUploadSource(video), {
    assetId: asset.id,
    ...(terminal ? { terminal } : {})
  })
}
