import { once } from 'events'
import fs from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import path from 'path'

import { prisma } from '@core/prisma/media/client'

import { resetArclightMediaCache } from '../lib/arclightCacheReset'
import {
  type BackfillAuditRecord,
  type BackfillProvider,
  type BackfillSummary,
  type DownloadSizeBackfillFilters,
  assertValidBatchSize,
  emptyBackfillSummary,
  runDownloadSizeBackfill
} from '../lib/downloadSizeBackfill'
import { logger } from '../logger'

import { hasFlag } from './cliFlags'

const REPORT_DIR = path.resolve('.cache/api-media')
const REPORT_PATH = path.join(REPORT_DIR, 'download-size-backfill-report.jsonl')
const CURSOR_PATH = path.join(REPORT_DIR, 'download-size-backfill-cursor.json')

type SavedCursor = {
  lastProcessedId: string | null
  apply: boolean
  verify?: boolean
  filters: DownloadSizeBackfillFilters
  applied?: number
  appliedVideoVariantIds?: string[]
  pendingVideoVariantIds?: string[]
}

/**
 * What earlier runs of a resumed backfill wrote. A run killed before its
 * `finally` never cleared the cache or reindexed, and the rows it fixed now
 * count as unchanged, so the resumed run has to refresh them too.
 * `pendingVideoVariantIds` is saved before a batch writes, so a run killed
 * mid-batch still leaves behind every variant that batch may have changed.
 */
type ResumeState = {
  lastProcessedId: string | null
  applied: number
  appliedVideoVariantIds: Set<string>
  pendingVideoVariantIds: Set<string>
}

const freshResumeState = (): ResumeState => ({
  lastProcessedId: null,
  applied: 0,
  appliedVideoVariantIds: new Set(),
  pendingVideoVariantIds: new Set()
})

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string')
}

function parseProviderFilter(
  value: string | undefined
): BackfillProvider | undefined {
  if (value == null || value === '') return undefined
  if (value === 'mux' || value === 'r2' || value === 'legacy') return value
  throw new Error(
    `Invalid provider filter: ${value}. Expected mux, r2, or legacy`
  )
}

function parseBatchSizeEnv(value: string | undefined): number | undefined {
  if (value == null || value === '') return undefined
  if (!/^-?\d+$/.test(value)) {
    throw new Error(
      `Invalid DOWNLOAD_SIZE_BACKFILL_BATCH_SIZE: ${value}. Expected an integer.`
    )
  }
  return assertValidBatchSize(Number(value))
}

function filtersEqual(
  a: DownloadSizeBackfillFilters,
  b: DownloadSizeBackfillFilters
): boolean {
  return (
    (a.downloadId ?? null) === (b.downloadId ?? null) &&
    (a.videoVariantId ?? null) === (b.videoVariantId ?? null) &&
    (a.provider ?? null) === (b.provider ?? null)
  )
}

function isSavedCursor(value: unknown): value is SavedCursor {
  if (typeof value !== 'object' || value == null) return false
  const candidate = value as Partial<SavedCursor>
  return (
    ('lastProcessedId' in candidate
      ? typeof candidate.lastProcessedId === 'string' ||
        candidate.lastProcessedId === null
      : false) &&
    typeof candidate.apply === 'boolean' &&
    typeof candidate.filters === 'object' &&
    candidate.filters != null &&
    (candidate.applied == null || typeof candidate.applied === 'number') &&
    (candidate.appliedVideoVariantIds == null ||
      isStringArray(candidate.appliedVideoVariantIds)) &&
    (candidate.pendingVideoVariantIds == null ||
      isStringArray(candidate.pendingVideoVariantIds))
  )
}

/**
 * Loads a saved cursor only when it was produced by a run with the same
 * apply mode, verify mode and filters. A cursor bound to a different configuration is
 * discarded (resume starts from the beginning) instead of silently
 * skipping every row at or before it — e.g. a dry-run cursor accepted by
 * an apply run would leave everything up to that point unrepaired.
 */
async function loadCursor(
  apply: boolean,
  verify: boolean,
  filters: DownloadSizeBackfillFilters
): Promise<ResumeState> {
  let raw: string
  try {
    raw = await readFile(CURSOR_PATH, 'utf-8')
  } catch {
    return freshResumeState()
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return freshResumeState()
  }

  if (!isSavedCursor(parsed)) {
    logger.warn(
      { cursorPath: CURSOR_PATH },
      'Saved cursor has an unrecognized shape; starting from the beginning'
    )
    return freshResumeState()
  }

  if (
    parsed.apply !== apply ||
    (parsed.verify ?? false) !== verify ||
    !filtersEqual(parsed.filters, filters)
  ) {
    logger.warn(
      {
        cursorPath: CURSOR_PATH,
        savedApply: parsed.apply,
        savedVerify: parsed.verify ?? false,
        savedFilters: parsed.filters,
        requestedApply: apply,
        requestedVerify: verify,
        requestedFilters: filters
      },
      'Saved cursor was produced by a run with a different apply mode, verify mode or filters; starting from the beginning'
    )
    return freshResumeState()
  }

  return {
    lastProcessedId: parsed.lastProcessedId,
    applied: parsed.applied ?? 0,
    appliedVideoVariantIds: new Set([
      ...(parsed.appliedVideoVariantIds ?? []),
      ...(parsed.pendingVideoVariantIds ?? [])
    ]),
    pendingVideoVariantIds: new Set()
  }
}

async function saveCursor(
  state: ResumeState,
  apply: boolean,
  verify: boolean,
  filters: DownloadSizeBackfillFilters
): Promise<void> {
  if (!fs.existsSync(REPORT_DIR)) {
    await mkdir(REPORT_DIR, { recursive: true })
  }
  const cursor: SavedCursor = {
    lastProcessedId: state.lastProcessedId,
    apply,
    verify,
    filters,
    applied: state.applied,
    appliedVideoVariantIds: [...state.appliedVideoVariantIds],
    pendingVideoVariantIds: [...state.pendingVideoVariantIds]
  }
  await writeFile(CURSOR_PATH, JSON.stringify(cursor, null, 2), 'utf-8')
}

/**
 * Writes each record and respects stream backpressure — a global backfill
 * can produce far more audit lines than fit in the stream's internal
 * buffer, so a write that returns false is followed by an awaited drain
 * before continuing. Records are written synchronously with the batch that
 * produced them, so the cursor (saved after this resolves) never advances
 * past an audit line that has not yet been queued to the stream.
 */
async function writeRecords(
  stream: fs.WriteStream,
  records: BackfillAuditRecord[]
): Promise<void> {
  for (const record of records) {
    const canContinue = stream.write(`${JSON.stringify(record)}\n`)
    if (!canContinue) {
      await once(stream, 'drain')
    }
  }
}

async function closeReportStream(stream: fs.WriteStream): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    stream.end((error?: NodeJS.ErrnoException | null) => {
      if (error != null) reject(error)
      else resolve()
    })
  })
}

function mergeSummary(target: BackfillSummary, batch: BackfillSummary): void {
  target.totalCandidates += batch.totalCandidates
  target.repairable += batch.repairable
  target.applied += batch.applied
  target.alreadyCorrected += batch.alreadyCorrected
  target.unchanged += batch.unchanged
  target.skipped += batch.skipped
  target.failed += batch.failed
  for (const field of ['size', 'bitrate', 'height', 'width'] as const) {
    target.differingFields[field] += batch.differingFields[field]
  }

  for (const provider of ['mux', 'r2', 'legacy'] as const) {
    const targetProvider = target.byProvider[provider]
    const batchProvider = batch.byProvider[provider]
    targetProvider.totalCandidates += batchProvider.totalCandidates
    targetProvider.applied += batchProvider.applied
    targetProvider.repairable += batchProvider.repairable
    targetProvider.alreadyCorrected += batchProvider.alreadyCorrected
    targetProvider.unchanged += batchProvider.unchanged
    targetProvider.skipped += batchProvider.skipped
    targetProvider.failed += batchProvider.failed
  }
}

/**
 * Sizes already written stay correct if this fails, so report it through the
 * exit code instead of throwing away the run's summary.
 */
async function clearArclightCache(): Promise<void> {
  try {
    const removed = await resetArclightMediaCache()
    logger.info({ removed }, 'Arclight media cache cleared')
  } catch (error) {
    logger.error(
      { error },
      'Arclight media cache was not cleared; it can serve old sizes for up to 72 hours'
    )
    process.exitCode = 1
  }
}

/**
 * api-media keeps its GraphQL responses in each server process's memory, which
 * this script cannot reach, so Arclight can refill its cache from them with
 * the old sizes until api-media restarts.
 */
function warnApiMediaResponseCache(): void {
  logger.warn(
    'api-media can still serve the old sizes from its in-memory response cache: restart api-media, then run this script with --clear-arclight-cache'
  )
}

/**
 * The Algolia video record carries the low and high Download sizes that
 * `/v2/resources` serves, so queue a reindex of every video whose sizes
 * changed. Imported here so a run that wrote nothing never connects to the
 * queue.
 */
async function reindexAlgoliaVideos(
  videoVariantIds: Set<string>
): Promise<void> {
  const { enqueueVideoAlgoliaSync, videoOnlyScope } = await import(
    /* webpackChunkName: 'videoAlgoliaSync' */
    '../workers/videoAlgoliaSync'
  )
  const { queue } = await import(
    /* webpackChunkName: 'videoAlgoliaSyncQueue' */
    '../workers/videoAlgoliaSync/queue'
  )
  try {
    const variants = await prisma.videoVariant.findMany({
      where: { id: { in: [...videoVariantIds] } },
      select: { videoId: true },
      distinct: ['videoId']
    })
    const unqueuedVideoIds: string[] = []
    for (const { videoId } of variants) {
      const queued = await enqueueVideoAlgoliaSync(
        videoId,
        videoOnlyScope,
        logger
      )
      if (!queued) unqueuedVideoIds.push(videoId)
    }
    if (unqueuedVideoIds.length > 0) {
      logger.error(
        {
          videos: variants.length,
          unqueued: unqueuedVideoIds.length,
          unqueuedVideoIds
        },
        'Algolia video reindex was not queued for some videos; /v2/resources serves old sizes until those videos are reindexed'
      )
      process.exitCode = 1
      return
    }
    logger.info({ videos: variants.length }, 'Algolia video reindex queued')
  } catch (error) {
    logger.error(
      { error },
      'Algolia video reindex was not queued; /v2/resources serves old sizes until those videos are reindexed'
    )
    process.exitCode = 1
  } finally {
    await queue.close()
  }
}

/**
 * Standalone Download-size backfill command. Repairs null/nonpositive
 * `size` values on existing Downloads from authoritative Mux, R2, and
 * legacy-URL provider data.
 *
 * Defaults to dry-run and processes all eligible rows globally in
 * resumable batches. Pass --apply to write, and --verify to check every
 * Download instead of only those without a size: Mux rows against Mux's
 * rendition filesize, bitrate, height and width, the rest against their URL's
 * Content-Length. A run
 * that wrote anything clears Arclight's cache and queues an Algolia reindex
 * of the affected videos. Optional filters
 * (DOWNLOAD_SIZE_BACKFILL_DOWNLOAD_ID, DOWNLOAD_SIZE_BACKFILL_VARIANT_ID,
 * DOWNLOAD_SIZE_BACKFILL_PROVIDER) scope a run for focused validation.
 * Pass --clear-arclight-cache alone to only clear Arclight's cache, after
 * api-media has restarted.
 */
async function main(): Promise<void> {
  if (hasFlag(process.argv, 'clear-arclight-cache')) {
    await clearArclightCache()
    return
  }

  const apply = hasFlag(process.argv, 'apply')
  const verify = hasFlag(process.argv, 'verify')
  const resume = process.env.DOWNLOAD_SIZE_BACKFILL_RESUME === 'true'
  // Validate at the command boundary, before any I/O — an invalid batch
  // size must never reach the query loop, where it can return zero rows
  // while hasMore stays true and the cursor never advances.
  const batchSize = parseBatchSizeEnv(
    process.env.DOWNLOAD_SIZE_BACKFILL_BATCH_SIZE?.trim()
  )

  const filters: DownloadSizeBackfillFilters = {
    downloadId:
      process.env.DOWNLOAD_SIZE_BACKFILL_DOWNLOAD_ID?.trim() || undefined,
    videoVariantId:
      process.env.DOWNLOAD_SIZE_BACKFILL_VARIANT_ID?.trim() || undefined,
    provider: parseProviderFilter(
      process.env.DOWNLOAD_SIZE_BACKFILL_PROVIDER?.trim()
    )
  }

  logger.info(
    { apply, verify, resume, filters },
    `Download size backfill starting (${apply ? 'apply' : 'dry-run'} mode)`
  )

  await mkdir(REPORT_DIR, { recursive: true })
  const reportStream = fs.createWriteStream(REPORT_PATH, {
    flags: resume ? 'a' : 'w'
  })

  // Without a listener, an async stream failure (disk full, path made
  // unwritable) is emitted as an unhandled 'error' event and aborts the
  // process before the summary log and the final cursor save -- leaving a
  // resume that cannot tell how far the audit report actually got. Record it
  // and let the run finish and report honestly instead.
  let reportStreamError: Error | null = null
  reportStream.on('error', (error) => {
    reportStreamError ??= error
    logger.error(
      { error, reportPath: REPORT_PATH },
      'Audit report write failed'
    )
  })

  const totalSummary = emptyBackfillSummary()
  const state = resume
    ? await loadCursor(apply, verify, filters)
    : freshResumeState()
  let hasMore = true
  let batchNumber = 0

  try {
    while (hasMore) {
      batchNumber++
      const result = await runDownloadSizeBackfill({
        apply,
        verify,
        batchSize,
        startAfterId: state.lastProcessedId,
        filters,
        beforeApply: async (candidates) => {
          state.pendingVideoVariantIds = new Set(
            candidates.flatMap(({ videoVariantId }) =>
              videoVariantId != null ? [videoVariantId] : []
            )
          )
          await saveCursor(state, apply, verify, filters)
        }
      })

      mergeSummary(totalSummary, result.summary)
      state.applied += result.summary.applied
      for (const record of result.records) {
        if (record.outcome === 'applied' && record.videoVariantId != null) {
          state.appliedVideoVariantIds.add(record.videoVariantId)
        }
      }
      state.pendingVideoVariantIds.clear()

      // Write this batch's records — and let the cursor move past them —
      // before starting the next batch, so a crash never leaves the cursor
      // ahead of unflushed audit lines.
      await writeRecords(reportStream, result.records)
      state.lastProcessedId = result.lastProcessedId
      hasMore = result.hasMore

      logger.info(
        {
          batchNumber,
          totalCandidates: result.summary.totalCandidates,
          repairable: result.summary.repairable,
          applied: result.summary.applied,
          alreadyCorrected: result.summary.alreadyCorrected,
          unchanged: result.summary.unchanged,
          skipped: result.summary.skipped,
          failed: result.summary.failed,
          differingFields: result.summary.differingFields
        },
        `Batch ${batchNumber} processed`
      )

      await saveCursor(state, apply, verify, filters)
    }
  } finally {
    const changedVideoVariantIds = new Set([
      ...state.appliedVideoVariantIds,
      ...state.pendingVideoVariantIds
    ])
    if (state.applied > 0 || changedVideoVariantIds.size > 0) {
      await clearArclightCache()
      warnApiMediaResponseCache()
    }
    if (changedVideoVariantIds.size > 0) {
      await reindexAlgoliaVideos(changedVideoVariantIds)
    }
    await closeReportStream(reportStream)
  }

  logger.info({ summary: totalSummary }, 'Download size backfill summary')
  logger.info({ reportPath: REPORT_PATH }, 'Audit report written')

  // Match the contract in recover-parent-variants.ts so a CI or Job wrapper
  // can tell a partially failed run from a clean one.
  if (totalSummary.failed > 0) {
    logger.error(
      { failed: totalSummary.failed },
      'Download size backfill completed with failures'
    )
    process.exitCode = 1
  }

  if (reportStreamError != null) {
    logger.error(
      { error: reportStreamError, reportPath: REPORT_PATH },
      'Audit report is incomplete; treat this run as unverified'
    )
    process.exitCode = 1
  }
}

if (require.main === module) {
  main()
    .then(() => prisma.$disconnect())
    .catch((error) => {
      logger.error({ error }, 'Download size backfill failed')
      return prisma.$disconnect().finally(() => process.exit(1))
    })
}

export { main }
