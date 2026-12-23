import path from 'path'

import { type Mock, vi } from 'vitest'

import { prismaMock } from '../../test/prismaMock'
import { resetArclightMediaCache } from '../lib/arclightCacheReset'
import {
  type DownloadSizeBackfillResult,
  emptyBackfillSummary,
  runDownloadSizeBackfill
} from '../lib/downloadSizeBackfill'
import { logger } from '../logger'
import { enqueueVideoAlgoliaSync } from '../workers/videoAlgoliaSync'
import { queue } from '../workers/videoAlgoliaSync/queue'

// eslint-disable-next-line import/order -- must follow the mocks above
import { main } from './backfill-download-sizes'

vi.mock('../lib/downloadSizeBackfill', async () => {
  const actual = await vi.importActual<
    typeof import('../lib/downloadSizeBackfill')
  >('../lib/downloadSizeBackfill')
  return { ...actual, runDownloadSizeBackfill: vi.fn() }
})

vi.mock('../lib/arclightCacheReset', () => ({
  resetArclightMediaCache: vi.fn().mockResolvedValue(0)
}))

vi.mock('../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn().mockResolvedValue(true),
  videoOnlyScope: { syncVideoRecord: true }
}))

vi.mock('../workers/videoAlgoliaSync/queue', () => ({
  queue: { close: vi.fn().mockResolvedValue(undefined) }
}))

const files = new Map<string, string>()

vi.mock('fs', () => {
  const fsMock = {
    existsSync: vi.fn(() => true),
    createWriteStream: vi.fn(() => ({
      write: vi.fn(() => true),
      end: vi.fn((cb?: (error?: Error | null) => void) => cb?.(null)),
      on: vi.fn()
    }))
  }
  return { ...fsMock, default: fsMock }
})

vi.mock('fs/promises', () => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  readFile: vi.fn((path: string) => {
    if (!files.has(path)) {
      const error: NodeJS.ErrnoException = new Error('ENOENT')
      error.code = 'ENOENT'
      return Promise.reject(error)
    }
    return Promise.resolve(files.get(path) as string)
  }),
  writeFile: vi.fn((path: string, data: string) => {
    files.set(path, data)
    return Promise.resolve()
  })
}))

const mockedRunDownloadSizeBackfill = runDownloadSizeBackfill as unknown as Mock

const ORIGINAL_ARGV = process.argv
const ORIGINAL_ENV = { ...process.env }

function batchResult(
  overrides: Partial<DownloadSizeBackfillResult> = {}
): DownloadSizeBackfillResult {
  return {
    summary: emptyBackfillSummary(),
    records: [],
    lastProcessedId: null,
    hasMore: false,
    ...overrides
  }
}

describe('backfill-download-sizes main (resumability)', () => {
  beforeEach(() => {
    files.clear()
    mockedRunDownloadSizeBackfill.mockReset()
    vi.mocked(resetArclightMediaCache).mockReset().mockResolvedValue(0)
    vi.mocked(enqueueVideoAlgoliaSync).mockClear()
    vi.mocked(queue.close).mockClear()
    process.exitCode = undefined
    process.env = { ...ORIGINAL_ENV }
    delete process.env.DOWNLOAD_SIZE_BACKFILL_RESUME
    delete process.env.DOWNLOAD_SIZE_BACKFILL_BATCH_SIZE
    delete process.env.DOWNLOAD_SIZE_BACKFILL_DOWNLOAD_ID
    delete process.env.DOWNLOAD_SIZE_BACKFILL_VARIANT_ID
    delete process.env.DOWNLOAD_SIZE_BACKFILL_PROVIDER
    process.argv = ['node', 'backfill-download-sizes.ts']
  })

  afterAll(() => {
    process.exitCode = undefined
    process.argv = ORIGINAL_ARGV
    process.env = ORIGINAL_ENV
  })

  it('resumes from the saved cursor on a later run with the same apply mode and filters', async () => {
    process.argv.push('--apply')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'

    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd5', hasMore: false })
    )
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenCalledWith(
      expect.objectContaining({ startAfterId: null })
    )

    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd9', hasMore: false })
    )
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenLastCalledWith(
      expect.objectContaining({ startAfterId: 'd5' })
    )
  })

  it('discards the saved cursor and starts over when apply mode differs from the saved run', async () => {
    process.argv.push('--apply')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd5', hasMore: false })
    )
    await main()

    process.argv = ['node', 'backfill-download-sizes.ts']
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(batchResult())
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenLastCalledWith(
      expect.objectContaining({ startAfterId: null })
    )
  })

  it('discards the saved cursor and starts over when filters differ from the saved run', async () => {
    process.argv.push('--apply')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd5', hasMore: false })
    )
    await main()

    process.env.DOWNLOAD_SIZE_BACKFILL_PROVIDER = 'mux'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(batchResult())
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenLastCalledWith(
      expect.objectContaining({ startAfterId: null })
    )
  })

  it('starts from the beginning when resume is not requested, even with a saved cursor', async () => {
    process.argv.push('--apply')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd5', hasMore: false })
    )
    await main()

    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'false'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(batchResult())
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenLastCalledWith(
      expect.objectContaining({ startAfterId: null })
    )
  })

  it('passes --verify through and does not resume a cursor from a run without it', async () => {
    process.argv.push('--apply')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ lastProcessedId: 'd5' })
    )
    await main()

    process.argv.push('--verify')
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(batchResult())
    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenLastCalledWith(
      expect.objectContaining({ verify: true, startAfterId: null })
    )
  })

  it('totals the differing fields across batches in the summary', async () => {
    const info = vi.spyOn(logger, 'info')
    const summaryWith = (
      differingFields: DownloadSizeBackfillResult['summary']['differingFields']
    ) => ({ ...emptyBackfillSummary(), differingFields })
    mockedRunDownloadSizeBackfill
      .mockResolvedValueOnce(
        batchResult({
          summary: summaryWith({ size: 1, bitrate: 2, height: 3, width: 4 }),
          lastProcessedId: 'd5',
          hasMore: true
        })
      )
      .mockResolvedValueOnce(
        batchResult({
          summary: summaryWith({ size: 10, bitrate: 20, height: 30, width: 40 })
        })
      )

    await main()

    expect(info).toHaveBeenCalledWith(
      {
        summary: expect.objectContaining({
          differingFields: { size: 11, bitrate: 22, height: 33, width: 44 }
        })
      },
      'Download size backfill summary'
    )
    info.mockRestore()
  })

  it('clears the Arclight cache once after a run that changed sizes', async () => {
    process.argv.push('--apply')
    mockedRunDownloadSizeBackfill
      .mockResolvedValueOnce(
        batchResult({
          summary: { ...emptyBackfillSummary(), applied: 2 },
          lastProcessedId: 'd5',
          hasMore: true
        })
      )
      .mockResolvedValueOnce(batchResult({ lastProcessedId: 'd9' }))

    await main()

    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
  })

  it('clears the Arclight cache for batches already written when a later batch throws', async () => {
    process.argv.push('--apply')
    mockedRunDownloadSizeBackfill
      .mockResolvedValueOnce(
        batchResult({
          summary: { ...emptyBackfillSummary(), applied: 1 },
          lastProcessedId: 'd5',
          hasMore: true
        })
      )
      .mockRejectedValueOnce(new Error('database unavailable'))

    await expect(main()).rejects.toThrow('database unavailable')

    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
  })

  it('tells the operator to restart api-media and clear the Arclight cache again after a run that changed sizes', async () => {
    const warn = vi.spyOn(logger, 'warn')
    process.argv.push('--apply')
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ summary: { ...emptyBackfillSummary(), applied: 1 } })
    )

    await main()

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('--clear-arclight-cache')
    )
    warn.mockRestore()
  })

  it('only clears the Arclight cache when passed --clear-arclight-cache', async () => {
    process.argv.push('--clear-arclight-cache')

    await main()

    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
    expect(mockedRunDownloadSizeBackfill).not.toHaveBeenCalled()
    expect(process.exitCode).toBeUndefined()
  })

  it('exits non-zero when --clear-arclight-cache could not clear the cache', async () => {
    process.argv.push('--clear-arclight-cache')
    vi.mocked(resetArclightMediaCache).mockRejectedValue(
      new Error('redis unavailable')
    )

    await main()

    expect(process.exitCode).toBe(1)
  })

  it('leaves the Arclight cache alone when nothing was written', async () => {
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ summary: { ...emptyBackfillSummary(), repairable: 3 } })
    )

    await main()

    expect(resetArclightMediaCache).not.toHaveBeenCalled()
  })

  it('exits non-zero when the Arclight cache could not be cleared', async () => {
    process.argv.push('--apply')
    vi.mocked(resetArclightMediaCache).mockRejectedValue(
      new Error('redis unavailable')
    )
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ summary: { ...emptyBackfillSummary(), applied: 1 } })
    )

    await main()

    expect(process.exitCode).toBe(1)
  })

  it('queues an Algolia reindex once per video whose sizes were applied', async () => {
    process.argv.push('--apply')
    const appliedRecord = {
      downloadId: 'd1',
      videoVariantId: 'variant-1',
      provider: 'mux' as const,
      priorSize: 13138402,
      verifiedSize: 36614834,
      outcome: 'applied' as const,
      errorCode: null
    }
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({
        summary: { ...emptyBackfillSummary(), applied: 2 },
        records: [
          appliedRecord,
          { ...appliedRecord, downloadId: 'd2', videoVariantId: 'variant-2' },
          {
            ...appliedRecord,
            downloadId: 'd3',
            videoVariantId: 'variant-3',
            outcome: 'skipped'
          }
        ]
      })
    )
    prismaMock.videoVariant.findMany.mockResolvedValue([
      { videoId: 'video-1' }
    ] as any)

    await main()

    expect(prismaMock.videoVariant.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['variant-1', 'variant-2'] } },
      select: { videoId: true },
      distinct: ['videoId']
    })
    expect(enqueueVideoAlgoliaSync).toHaveBeenCalledTimes(1)
    expect(enqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'video-1',
      { syncVideoRecord: true },
      expect.anything()
    )
    expect(queue.close).toHaveBeenCalledTimes(1)
  })

  it('refreshes rows an interrupted apply run wrote when that run is resumed', async () => {
    process.argv.push('--apply', '--verify')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    const cursorPath = path.join(
      path.resolve('.cache/api-media'),
      'download-size-backfill-cursor.json'
    )
    files.set(
      cursorPath,
      JSON.stringify({
        lastProcessedId: 'd5',
        apply: true,
        verify: true,
        filters: {},
        applied: 1,
        appliedVideoVariantIds: ['variant-1']
      })
    )
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({
        summary: { ...emptyBackfillSummary(), unchanged: 4 },
        lastProcessedId: 'd9'
      })
    )
    prismaMock.videoVariant.findMany.mockResolvedValue([
      { videoId: 'video-1' }
    ] as any)

    await main()

    expect(mockedRunDownloadSizeBackfill).toHaveBeenCalledWith(
      expect.objectContaining({ startAfterId: 'd5' })
    )
    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
    expect(prismaMock.videoVariant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['variant-1'] } } })
    )
    expect(enqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'video-1',
      { syncVideoRecord: true },
      expect.anything()
    )
  })

  it('saves the variants a batch may write before it writes them, so a killed run is refreshed on resume', async () => {
    process.argv.push('--apply', '--verify')
    process.env.DOWNLOAD_SIZE_BACKFILL_RESUME = 'true'
    const cursorPath = path.join(
      path.resolve('.cache/api-media'),
      'download-size-backfill-cursor.json'
    )
    let cursorAtWriteTime: unknown = null
    mockedRunDownloadSizeBackfill.mockImplementationOnce(
      async ({ beforeApply }) => {
        await beforeApply([
          { id: 'd1', videoVariantId: 'variant-1' },
          { id: 'd2', videoVariantId: null }
        ])
        cursorAtWriteTime = JSON.parse(files.get(cursorPath) as string)
        return batchResult({ lastProcessedId: 'd2' })
      }
    )

    await main()

    expect(cursorAtWriteTime).toMatchObject({
      lastProcessedId: null,
      pendingVideoVariantIds: ['variant-1']
    })

    files.set(cursorPath, JSON.stringify(cursorAtWriteTime))
    vi.mocked(resetArclightMediaCache).mockClear()
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ summary: { ...emptyBackfillSummary(), unchanged: 2 } })
    )
    prismaMock.videoVariant.findMany.mockResolvedValue([
      { videoId: 'video-1' }
    ] as any)

    await main()

    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
    expect(prismaMock.videoVariant.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: { in: ['variant-1'] } } })
    )
  })

  it('refreshes the variants of a batch that throws after it started writing', async () => {
    process.argv.push('--apply')
    mockedRunDownloadSizeBackfill.mockImplementationOnce(
      async ({ beforeApply }) => {
        await beforeApply([{ id: 'd1', videoVariantId: 'variant-1' }])
        throw new Error('connection lost')
      }
    )
    prismaMock.videoVariant.findMany.mockResolvedValue([
      { videoId: 'video-1' }
    ] as any)

    await expect(main()).rejects.toThrow('connection lost')

    expect(resetArclightMediaCache).toHaveBeenCalledTimes(1)
    expect(enqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'video-1',
      { syncVideoRecord: true },
      expect.anything()
    )
  })

  it('exits non-zero when a video could not be queued for an Algolia reindex', async () => {
    process.argv.push('--apply')
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({
        summary: { ...emptyBackfillSummary(), applied: 2 },
        records: [
          {
            downloadId: 'd1',
            videoVariantId: 'variant-1',
            provider: 'mux',
            priorSize: 13138402,
            verifiedSize: 36614834,
            outcome: 'applied',
            errorCode: null
          },
          {
            downloadId: 'd2',
            videoVariantId: 'variant-2',
            provider: 'mux',
            priorSize: 13138402,
            verifiedSize: 36614834,
            outcome: 'applied',
            errorCode: null
          }
        ]
      })
    )
    prismaMock.videoVariant.findMany.mockResolvedValue([
      { videoId: 'video-1' },
      { videoId: 'video-2' }
    ] as any)
    vi.mocked(enqueueVideoAlgoliaSync)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)

    await main()

    expect(enqueueVideoAlgoliaSync).toHaveBeenCalledTimes(2)
    expect(process.exitCode).toBe(1)
    expect(queue.close).toHaveBeenCalledTimes(1)
  })

  it('does not touch the Algolia queue when nothing was written', async () => {
    mockedRunDownloadSizeBackfill.mockResolvedValueOnce(
      batchResult({ summary: { ...emptyBackfillSummary(), repairable: 3 } })
    )

    await main()

    expect(enqueueVideoAlgoliaSync).not.toHaveBeenCalled()
    expect(queue.close).not.toHaveBeenCalled()
  })
})
