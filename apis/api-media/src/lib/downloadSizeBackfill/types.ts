export type BackfillProvider = 'mux' | 'r2' | 'legacy'

export type BackfillOutcome =
  | 'repairable'
  | 'applied'
  | 'alreadyCorrected'
  | 'unchanged'
  | 'skipped'
  | 'failed'

export type BackfillErrorCode =
  | 'noRenditionMatch'
  | 'httpUnreachable'
  | 'invalidLength'
  | 'sizeConflict'
  | 'missingAsset'
  | 'writeConflict'
  | 'unknown'

export type MuxRenditionFields = {
  bitrate: number
  height: number
  width: number
}

/** The Download fields a verify run can correct. */
export type BackfillField = 'size' | keyof MuxRenditionFields

export type BackfillAuditRecord = {
  downloadId: string
  videoVariantId: string | null
  provider: BackfillProvider
  priorSize: number | null
  verifiedSize: number | null
  priorBitrate?: number | null
  verifiedBitrate?: number
  priorHeight?: number | null
  verifiedHeight?: number
  priorWidth?: number | null
  verifiedWidth?: number
  outcome: BackfillOutcome
  errorCode: BackfillErrorCode | null
}

export type BackfillProviderSummary = {
  totalCandidates: number
  repairable: number
  applied: number
  alreadyCorrected: number
  unchanged: number
  skipped: number
  failed: number
}

export type BackfillSummary = {
  totalCandidates: number
  repairable: number
  applied: number
  alreadyCorrected: number
  unchanged: number
  skipped: number
  failed: number
  /** Repairable or applied rows whose stored value differed, per field. */
  differingFields: Record<BackfillField, number>
  byProvider: Record<BackfillProvider, BackfillProviderSummary>
}

export type ResolveSizeResult =
  | { size: number; errorCode: null; renditionFields?: MuxRenditionFields }
  | { size: null; errorCode: BackfillErrorCode }

export type HttpHeadersResult = {
  ok: boolean
  status: number
  contentLength: string | null
  contentRangeTotal: number | null
}

export interface HttpSizeClient {
  head: (url: string) => Promise<HttpHeadersResult>
  rangeGet: (url: string) => Promise<HttpHeadersResult>
}

export type MuxStaticRenditionFile = {
  resolution?: string | null
  filesize?: string | null
  status?: string | null
  bitrate?: number | null
  height?: number | null
  width?: number | null
}

export type MuxAssetLike = {
  playback_ids?: Array<{ id?: string | null } | null> | null
  static_renditions?: {
    files?: Array<MuxStaticRenditionFile | null> | null
  } | null
}

export interface MuxAssetFetcher {
  getAsset: (muxAssetId: string) => Promise<MuxAssetLike | null>
}

export type DownloadCandidate = {
  id: string
  size: number | null
  bitrate: number | null
  height: number | null
  width: number | null
  url: string
  assetId: string | null
  videoVariantId: string | null
  asset: { contentLength: bigint } | null
  videoVariant: {
    muxVideoId: string | null
    muxVideo: { assetId: string | null } | null
  } | null
}
