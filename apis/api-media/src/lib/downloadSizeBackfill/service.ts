import { Prisma, prisma } from '@core/prisma/media/client'

import { logger } from '../../logger'
import { getVideo } from '../../schema/mux/video/service'
import { createConcurrencyLimiter } from '../concurrencyLimiter'

import { MUX_STREAM_BASE_URL, classifyProvider } from './classifyProvider'
import { createFetchHttpSizeClient, resolveHttpSize } from './httpSize'
import { resolveLegacySize } from './resolveLegacySize'
import { resolveMuxSize } from './resolveMuxSize'
import { resolveR2Size } from './resolveR2Size'
import type {
  BackfillAuditRecord,
  BackfillField,
  BackfillProvider,
  BackfillProviderSummary,
  BackfillSummary,
  DownloadCandidate,
  HttpSizeClient,
  MuxAssetFetcher,
  MuxAssetLike,
  MuxRenditionFields,
  ResolveSizeResult
} from './types'

export type DownloadSizeBackfillFilters = {
  downloadId?: string
  videoVariantId?: string
  provider?: BackfillProvider
}

export type DownloadSizeBackfillOptions = {
  apply: boolean
  /**
   * Check every Download, not only those with a null or nonpositive size.
   * Mux rows are checked against Mux's static rendition, mapped to size,
   * bitrate, height and width as createDownloadsFromMuxAsset writes them;
   * every other row, and a Mux row without a usable rendition, only against
   * the length its URL reports.
   */
  verify?: boolean
  batchSize?: number
  startAfterId?: string | null
  filters?: DownloadSizeBackfillFilters
  httpClient?: HttpSizeClient
  muxAssetFetcher?: MuxAssetFetcher
  /**
   * In apply mode, awaited with the batch's candidates before any of them is
   * written, so a caller can durably record work a write will leave behind.
   */
  beforeApply?: (candidates: DownloadCandidate[]) => Promise<void>
}

export type DownloadSizeBackfillResult = {
  summary: BackfillSummary
  records: BackfillAuditRecord[]
  lastProcessedId: string | null
  hasMore: boolean
}

const DEFAULT_BATCH_SIZE = 500
const DEFAULT_MUX_CONCURRENCY = 3
const DEFAULT_R2_CONCURRENCY = 10
const DEFAULT_LEGACY_CONCURRENCY = 3
// Verify mode sends the R2 file host only HEAD requests (a one-byte Range
// request if that fails) and covers the whole catalog, so it can run wider
// there. Mux rows still query the
// rate-limited Mux API and keep its default.
const VERIFY_CONCURRENCY = 20

const MISSING_SIZE_WHERE = {
  OR: [{ size: null }, { size: { lte: 0 } }]
} satisfies Prisma.VideoVariantDownloadWhereInput

/**
 * Rejects an invalid batch size before it can reach the Prisma query. A
 * zero, negative, non-finite, fractional, or unsafe value would make
 * `take: batchSize` return no rows while `hasMore` stays true forever,
 * looping without ever advancing the cursor.
 */
export function assertValidBatchSize(batchSize: number | undefined): number {
  if (batchSize == null) return DEFAULT_BATCH_SIZE
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error(
      `Invalid batchSize: ${batchSize}. Expected a finite positive safe integer.`
    )
  }
  return batchSize
}

function createDefaultMuxAssetFetcher(): MuxAssetFetcher {
  return {
    async getAsset(muxAssetId) {
      try {
        return await getVideo(muxAssetId, false)
      } catch (error) {
        // A null asset is not a dead end: resolveMuxSize treats it as "no
        // rendition metadata" and falls back to HTTP sizing, which usually
        // still resolves the length. So keep returning null rather than
        // letting this throw -- but log it, because an outage and an asset
        // that genuinely has no renditions are otherwise indistinguishable
        // in the audit report.
        logger.warn(
          { error, muxAssetId },
          'Mux asset lookup failed; falling back to HTTP size resolution'
        )
        return null
      }
    }
  }
}

function emptyProviderSummary(): BackfillProviderSummary {
  return {
    totalCandidates: 0,
    repairable: 0,
    applied: 0,
    alreadyCorrected: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0
  }
}

/** The zero-valued summary shape, shared with the CLI script so both start every run from the same shape. */
export function emptyBackfillSummary(): BackfillSummary {
  return {
    ...emptyProviderSummary(),
    differingFields: { size: 0, bitrate: 0, height: 0, width: 0 },
    byProvider: {
      mux: emptyProviderSummary(),
      r2: emptyProviderSummary(),
      legacy: emptyProviderSummary()
    }
  }
}

function toDownloadCandidate(row: {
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
}): DownloadCandidate {
  return row
}

function differingFields(
  record: Omit<BackfillAuditRecord, 'outcome' | 'errorCode'>
): BackfillField[] {
  const comparisons: Array<
    [BackfillField, number | null | undefined, number | null | undefined]
  > = [
    ['size', record.priorSize, record.verifiedSize],
    ['bitrate', record.priorBitrate, record.verifiedBitrate],
    ['height', record.priorHeight, record.verifiedHeight],
    ['width', record.priorWidth, record.verifiedWidth]
  ]
  return comparisons.flatMap(([field, prior, verified]) =>
    verified !== undefined && prior !== verified ? [field] : []
  )
}

function renditionAudit(
  candidate: DownloadCandidate,
  fields: MuxRenditionFields
): Partial<BackfillAuditRecord> {
  return {
    priorBitrate: candidate.bitrate,
    verifiedBitrate: fields.bitrate,
    priorHeight: candidate.height,
    verifiedHeight: fields.height,
    priorWidth: candidate.width,
    verifiedWidth: fields.width
  }
}

function accumulate(
  summary: BackfillSummary,
  record: BackfillAuditRecord
): void {
  summary.totalCandidates++
  summary[record.outcome]++

  if (record.outcome === 'repairable' || record.outcome === 'applied') {
    for (const field of differingFields(record)) {
      summary.differingFields[field]++
    }
  }

  const providerSummary = summary.byProvider[record.provider]
  providerSummary.totalCandidates++
  providerSummary[record.outcome]++
}

const NOT_MUX = { url: { not: { startsWith: MUX_STREAM_BASE_URL } } }

const PROVIDER_WHERE: Record<
  BackfillProvider,
  Prisma.VideoVariantDownloadWhereInput
> = {
  mux: { url: { startsWith: MUX_STREAM_BASE_URL } },
  r2: { AND: [NOT_MUX, { assetId: { not: null } }] },
  legacy: { AND: [NOT_MUX, { assetId: null }] }
}

function buildProviderWhere(
  provider: BackfillProvider | undefined
): Prisma.VideoVariantDownloadWhereInput | undefined {
  return provider != null ? PROVIDER_WHERE[provider] : undefined
}

type ProviderResolutionContext = {
  httpClient: HttpSizeClient
  muxAssetFetcher: MuxAssetFetcher
  muxAssetCache: Map<string, Promise<MuxAssetLike | null>>
  verify: boolean
  httpSizeCache: Map<string, Promise<ResolveSizeResult>>
}

async function resolveFromUrl(
  url: string,
  ctx: ProviderResolutionContext
): Promise<ResolveSizeResult> {
  let pending = ctx.httpSizeCache.get(url)
  if (pending == null) {
    pending = resolveHttpSize(url, ctx.httpClient)
    ctx.httpSizeCache.set(url, pending)
  }
  return await pending
}

async function resolveMux(
  candidate: DownloadCandidate,
  ctx: ProviderResolutionContext
): Promise<ResolveSizeResult> {
  const muxAssetId = candidate.videoVariant?.muxVideo?.assetId ?? null
  let muxAsset: MuxAssetLike | null = null
  if (muxAssetId != null) {
    let pending = ctx.muxAssetCache.get(muxAssetId)
    if (pending == null) {
      pending = ctx.muxAssetFetcher.getAsset(muxAssetId)
      ctx.muxAssetCache.set(muxAssetId, pending)
    }
    muxAsset = await pending
  }
  return resolveMuxSize(candidate.url, muxAsset, ctx.httpClient)
}

const PROVIDER_RESOLVERS: Record<
  BackfillProvider,
  (
    candidate: DownloadCandidate,
    ctx: ProviderResolutionContext
  ) => Promise<ResolveSizeResult>
> = {
  mux: resolveMux,
  r2: async (candidate) => resolveR2Size(candidate.asset),
  legacy: async (candidate, ctx) =>
    resolveLegacySize(candidate.url, ctx.httpClient)
}

async function resolveForProvider(
  candidate: DownloadCandidate,
  provider: BackfillProvider,
  ctx: ProviderResolutionContext
): Promise<ResolveSizeResult> {
  if (ctx.verify && provider !== 'mux')
    return resolveFromUrl(candidate.url, ctx)
  return PROVIDER_RESOLVERS[provider](candidate, ctx)
}

async function processCandidate(
  candidate: DownloadCandidate,
  provider: BackfillProvider,
  apply: boolean,
  ctx: ProviderResolutionContext
): Promise<BackfillAuditRecord> {
  let base: Omit<
    BackfillAuditRecord,
    'verifiedSize' | 'outcome' | 'errorCode'
  > = {
    downloadId: candidate.id,
    videoVariantId: candidate.videoVariantId,
    provider,
    priorSize: candidate.size
  }

  let resolved: ResolveSizeResult
  try {
    resolved = await resolveForProvider(candidate, provider, ctx)
  } catch (error) {
    logger.error(
      { error, downloadId: candidate.id, provider },
      'Download size resolution failed'
    )
    return {
      ...base,
      verifiedSize: null,
      outcome: 'failed',
      errorCode: 'unknown'
    }
  }

  if (resolved.size == null) {
    return {
      ...base,
      verifiedSize: null,
      outcome: 'skipped',
      errorCode: resolved.errorCode
    }
  }

  // Rendition fields are only corrected by a verify run.
  const renditionFields = ctx.verify ? resolved.renditionFields : undefined
  if (renditionFields != null) {
    base = { ...base, ...renditionAudit(candidate, renditionFields) }
  }
  const verified = { size: resolved.size, ...renditionFields }
  const checked = {
    size: candidate.size,
    ...(renditionFields != null
      ? {
          bitrate: candidate.bitrate,
          height: candidate.height,
          width: candidate.width
        }
      : {})
  }

  if (
    ctx.verify &&
    differingFields({ ...base, verifiedSize: resolved.size }).length === 0
  ) {
    return {
      ...base,
      verifiedSize: resolved.size,
      outcome: 'unchanged',
      errorCode: null
    }
  }

  if (!apply) {
    return {
      ...base,
      verifiedSize: resolved.size,
      outcome: 'repairable',
      errorCode: null
    }
  }

  try {
    // Conditional write: only rows still null/nonpositive (or, in verify mode,
    // still holding the URL and values that were checked) at write time are
    // touched, so a concurrent correction is never overwritten. URL, quality,
    // provider, and asset links are untouched.
    const updateResult = await prisma.videoVariantDownload.updateMany({
      where: {
        id: candidate.id,
        ...(ctx.verify
          ? { url: candidate.url, ...checked }
          : MISSING_SIZE_WHERE)
      },
      data: verified
    })

    if (updateResult.count === 0) {
      return {
        ...base,
        verifiedSize: resolved.size,
        outcome: 'alreadyCorrected',
        errorCode: null
      }
    }

    return {
      ...base,
      verifiedSize: resolved.size,
      outcome: 'applied',
      errorCode: null
    }
  } catch (error) {
    logger.error(
      { error, downloadId: candidate.id, provider },
      'Download size write failed'
    )
    return {
      ...base,
      verifiedSize: resolved.size,
      outcome: 'failed',
      errorCode: 'unknown'
    }
  }
}

/**
 * Finds every Download with a null or nonpositive size, resolves an
 * authoritative byte length per provider, and conditionally repairs it.
 * With `verify`, checks every Download (Mux rows against Mux's rendition
 * filesize, bitrate, height and width, the rest against their URL's length)
 * and corrects any that disagree; matches are only counted.
 * Defaults to dry-run (apply: false). Processes one bounded, resumable
 * batch per call — pass the previous result's lastProcessedId back in as
 * startAfterId to continue. A single row's failure never aborts the batch.
 */
export async function runDownloadSizeBackfill(
  options: DownloadSizeBackfillOptions
): Promise<DownloadSizeBackfillResult> {
  const batchSize = assertValidBatchSize(options.batchSize)
  const verify = options.verify ?? false
  const httpClient = options.httpClient ?? createFetchHttpSizeClient()
  const muxAssetFetcher =
    options.muxAssetFetcher ?? createDefaultMuxAssetFetcher()
  const limiters: Record<
    BackfillProvider,
    ReturnType<typeof createConcurrencyLimiter>
  > = {
    mux: createConcurrencyLimiter(DEFAULT_MUX_CONCURRENCY),
    r2: createConcurrencyLimiter(
      verify ? VERIFY_CONCURRENCY : DEFAULT_R2_CONCURRENCY
    ),
    legacy: createConcurrencyLimiter(DEFAULT_LEGACY_CONCURRENCY)
  }

  const filters = options.filters ?? {}
  const providerWhere = buildProviderWhere(filters.provider)

  const where: Prisma.VideoVariantDownloadWhereInput = {
    ...(verify ? {} : MISSING_SIZE_WHERE),
    ...(filters.downloadId != null ? { id: filters.downloadId } : {}),
    ...(filters.videoVariantId != null
      ? { videoVariantId: filters.videoVariantId }
      : {}),
    ...(providerWhere ?? {})
  }

  const rows = await prisma.videoVariantDownload.findMany({
    where,
    orderBy: { id: 'asc' },
    ...(options.startAfterId != null
      ? { cursor: { id: options.startAfterId }, skip: 1 }
      : {}),
    take: batchSize,
    select: {
      id: true,
      size: true,
      bitrate: true,
      height: true,
      width: true,
      url: true,
      assetId: true,
      videoVariantId: true,
      asset: { select: { contentLength: true } },
      videoVariant: {
        select: {
          muxVideoId: true,
          muxVideo: { select: { assetId: true } }
        }
      }
    }
  })
  const candidates: DownloadCandidate[] = rows.map(toDownloadCandidate)

  if (options.apply && candidates.length > 0) {
    await options.beforeApply?.(candidates)
  }

  const summary = emptyBackfillSummary()
  const records: BackfillAuditRecord[] = []
  const ctx: ProviderResolutionContext = {
    httpClient,
    muxAssetFetcher,
    muxAssetCache: new Map(),
    verify,
    httpSizeCache: new Map()
  }

  await Promise.all(
    candidates.map((candidate) => {
      const provider = classifyProvider(candidate)

      return limiters[provider](async () => {
        const record = await processCandidate(
          candidate,
          provider,
          options.apply,
          ctx
        )
        if (record.outcome !== 'unchanged') records.push(record)
        accumulate(summary, record)
      })
    })
  )

  const lastProcessedId = candidates.at(-1)?.id ?? options.startAfterId ?? null
  const hasMore = candidates.length === batchSize

  return { summary, records, lastProcessedId, hasMore }
}
