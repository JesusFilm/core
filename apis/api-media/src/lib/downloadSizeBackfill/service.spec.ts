import { prismaMock } from '../../../test/prismaMock'
import { previewMuxDownloadsFromAsset } from '../downloads'

import { runDownloadSizeBackfill } from './service'
import type {
  DownloadCandidate,
  HttpHeadersResult,
  HttpSizeClient,
  MuxAssetFetcher
} from './types'

function makeHeaders(
  overrides: Partial<HttpHeadersResult> = {}
): HttpHeadersResult {
  return {
    ok: true,
    status: 200,
    contentLength: null,
    contentRangeTotal: null,
    ...overrides
  }
}

function unreachableHttpClient(): HttpSizeClient {
  return {
    head: vi.fn().mockRejectedValue(new Error('network error')),
    rangeGet: vi.fn().mockRejectedValue(new Error('network error'))
  }
}

function candidate(overrides: Partial<DownloadCandidate>): DownloadCandidate {
  return {
    id: 'download-1',
    size: null,
    bitrate: null,
    height: null,
    width: null,
    url: 'https://legacy.example.com/file.mp4',
    assetId: null,
    videoVariantId: 'variant-1',
    asset: null,
    videoVariant: { muxVideoId: null, muxVideo: null },
    ...overrides
  }
}

describe('runDownloadSizeBackfill', () => {
  it('selects Downloads with null, zero, or negative size', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([])

    await runDownloadSizeBackfill({ apply: false })

    expect(prismaMock.videoVariantDownload.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ size: null }, { size: { lte: 0 } }]
        })
      })
    )
  })

  it('reports a dry-run candidate as repairable without writing', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1', url: 'https://legacy.example.com/a.mp4' })
    ] as any)

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '243808898' }))

    const result = await runDownloadSizeBackfill({ apply: false, httpClient })

    expect(result.records).toEqual([
      {
        downloadId: 'd1',
        videoVariantId: 'variant-1',
        provider: 'legacy',
        priorSize: null,
        verifiedSize: 243808898,
        outcome: 'repairable',
        errorCode: null
      }
    ])
    expect(result.summary.repairable).toBe(1)
    expect(result.summary.applied).toBe(0)
    expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
  })

  it('applies a conditional size-only write when a size is resolved', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1' })
    ] as any)
    prismaMock.videoVariantDownload.updateMany.mockResolvedValue({
      count: 1
    })

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '500' }))

    const result = await runDownloadSizeBackfill({ apply: true, httpClient })

    expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'd1',
        OR: [{ size: null }, { size: { lte: 0 } }]
      },
      data: { size: 500 }
    })
    expect(result.records[0]).toMatchObject({
      outcome: 'applied',
      verifiedSize: 500
    })
    expect(result.summary.applied).toBe(1)
  })

  it('hands the batch to beforeApply before writing any of it, and only in apply mode', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1' })
    ] as any)
    prismaMock.videoVariantDownload.updateMany.mockResolvedValue({
      count: 1
    })
    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '500' }))
    const beforeApply = vi.fn(async () => {
      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    await runDownloadSizeBackfill({ apply: false, httpClient, beforeApply })
    expect(beforeApply).not.toHaveBeenCalled()

    await runDownloadSizeBackfill({ apply: true, httpClient, beforeApply })
    expect(beforeApply).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'd1', videoVariantId: 'variant-1' })
    ])
    expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalled()
  })

  it('performs no additional writes when apply runs a second time against the same row', async () => {
    // Models the row's real size in a mutable fixture rather than
    // pre-scripting mock return values, so findMany and updateMany stay
    // consistent with each other the way the actual conditional
    // `OR: [{ size: null }, { size: { lte: 0 } }]` selection would: once
    // the row is fixed, findMany stops returning it as a candidate at all.
    // A selection query that failed to re-exclude a corrected row, or an
    // update that failed to gate on the condition, would make this test
    // fail — a scripted mock-return-value sequence would not catch either.
    const row = { size: null as number | null }

    ;(prismaMock.videoVariantDownload.findMany as any).mockImplementation(
      async () =>
        row.size == null || row.size <= 0
          ? [candidate({ id: 'd1', size: row.size })]
          : []
    )
    ;(prismaMock.videoVariantDownload.updateMany as any).mockImplementation(
      async (args: any) => {
        if (row.size != null && row.size > 0) return { count: 0 }
        row.size = args.data.size
        return { count: 1 }
      }
    )

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '500' }))

    const first = await runDownloadSizeBackfill({ apply: true, httpClient })
    expect(first.records[0]).toMatchObject({
      outcome: 'applied',
      verifiedSize: 500
    })
    expect(first.summary.applied).toBe(1)
    expect(row.size).toBe(500)

    const second = await runDownloadSizeBackfill({ apply: true, httpClient })

    expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledTimes(1)
    expect(second.records).toEqual([])
    expect(second.summary.totalCandidates).toBe(0)
    expect(second.summary.applied).toBe(0)
  })

  it('records alreadyCorrected without overwriting when the row was corrected concurrently', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1' })
    ] as any)
    prismaMock.videoVariantDownload.updateMany.mockResolvedValue({
      count: 0
    })

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '500' }))

    const result = await runDownloadSizeBackfill({ apply: true, httpClient })

    expect(result.records[0]).toMatchObject({
      outcome: 'alreadyCorrected',
      verifiedSize: 500
    })
    expect(result.summary.alreadyCorrected).toBe(1)
    expect(result.summary.applied).toBe(0)
  })

  it('skips and reports an unreachable legacy URL rather than guessing', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1' })
    ] as any)

    const result = await runDownloadSizeBackfill({
      apply: true,
      httpClient: unreachableHttpClient()
    })

    expect(result.records[0]).toEqual({
      downloadId: 'd1',
      videoVariantId: 'variant-1',
      provider: 'legacy',
      priorSize: null,
      verifiedSize: null,
      outcome: 'skipped',
      errorCode: 'httpUnreachable'
    })
    expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    expect(result.summary.skipped).toBe(1)
  })

  it('resolves an R2-backed Download from its linked asset content length', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({
        id: 'd1',
        url: 'https://legacy.example.com/backup.mp4',
        assetId: 'asset-1',
        asset: { contentLength: BigInt(1296505318) }
      })
    ] as any)

    const result = await runDownloadSizeBackfill({
      apply: false,
      httpClient: unreachableHttpClient()
    })

    expect(result.records[0]).toMatchObject({
      provider: 'r2',
      verifiedSize: 1296505318,
      outcome: 'repairable'
    })
  })

  it('resolves a Mux-backed Download from static rendition metadata via the injected fetcher', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({
        id: 'd1',
        url: 'https://stream.mux.com/playback1/720p.mp4',
        videoVariant: {
          muxVideoId: 'mux-video-1',
          muxVideo: { assetId: 'mux-asset-1' }
        }
      })
    ] as any)

    const muxAssetFetcher: MuxAssetFetcher = {
      getAsset: vi.fn().mockResolvedValue({
        playback_ids: [{ id: 'playback1' }],
        static_renditions: {
          files: [
            { resolution: '720p', filesize: '1296505318', status: 'ready' }
          ]
        }
      })
    }

    const result = await runDownloadSizeBackfill({
      apply: false,
      httpClient: unreachableHttpClient(),
      muxAssetFetcher
    })

    expect(result.records[0]).toMatchObject({
      provider: 'mux',
      verifiedSize: 1296505318,
      outcome: 'repairable'
    })
    expect(muxAssetFetcher.getAsset).toHaveBeenCalledWith('mux-asset-1')
  })

  it('isolates a single row failure without aborting the rest of the batch', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({
        id: 'failing',
        url: 'https://stream.mux.com/playback1/720p.mp4',
        videoVariant: { muxVideoId: 'mv1', muxVideo: { assetId: 'asset-fail' } }
      }),
      candidate({ id: 'ok', url: 'https://legacy.example.com/ok.mp4' })
    ] as any)

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '42' }))

    const muxAssetFetcher: MuxAssetFetcher = {
      getAsset: vi.fn().mockRejectedValue(new Error('Mux API unavailable'))
    }

    const result = await runDownloadSizeBackfill({
      apply: false,
      httpClient,
      muxAssetFetcher
    })

    const failing = result.records.find((r) => r.downloadId === 'failing')
    const ok = result.records.find((r) => r.downloadId === 'ok')

    expect(failing).toMatchObject({ outcome: 'failed', errorCode: 'unknown' })
    expect(ok).toMatchObject({ outcome: 'repairable', verifiedSize: 42 })
    expect(result.summary.failed).toBe(1)
    expect(result.summary.repairable).toBe(1)
  })

  it('emits a redacted audit record with no raw URL or credentials', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({
        id: 'd1',
        url: 'https://legacy.example.com/secret?token=abc'
      })
    ] as any)

    const httpClient = unreachableHttpClient()
    httpClient.head = vi
      .fn()
      .mockResolvedValue(makeHeaders({ contentLength: '10' }))

    const result = await runDownloadSizeBackfill({ apply: false, httpClient })

    expect(Object.keys(result.records[0]).sort()).toEqual(
      [
        'downloadId',
        'videoVariantId',
        'provider',
        'priorSize',
        'verifiedSize',
        'outcome',
        'errorCode'
      ].sort()
    )
    expect(JSON.stringify(result.records[0])).not.toContain('token=abc')
  })

  it('paginates with a stable ID-based cursor and reports resumable progress', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd5' })
    ] as any)

    const result = await runDownloadSizeBackfill({
      apply: false,
      batchSize: 2,
      startAfterId: 'd4',
      httpClient: unreachableHttpClient()
    })

    expect(prismaMock.videoVariantDownload.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        cursor: { id: 'd4' },
        skip: 1,
        take: 2,
        orderBy: { id: 'asc' }
      })
    )
    expect(result.lastProcessedId).toBe('d5')
    // Fewer rows than the batch size means this was the final page.
    expect(result.hasMore).toBe(false)
  })

  it('reports hasMore when a full batch is returned', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([
      candidate({ id: 'd1' }),
      candidate({ id: 'd2' })
    ] as any)

    const result = await runDownloadSizeBackfill({
      apply: false,
      batchSize: 2,
      httpClient: unreachableHttpClient()
    })

    expect(result.hasMore).toBe(true)
    expect(result.lastProcessedId).toBe('d2')
  })

  it.each([0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid batch size before querying (%p)',
    async (batchSize) => {
      await expect(
        runDownloadSizeBackfill({ apply: false, batchSize })
      ).rejects.toThrow('Invalid batchSize')

      expect(prismaMock.videoVariantDownload.findMany).not.toHaveBeenCalled()
    }
  )

  describe('verify mode', () => {
    const muxUrl = 'https://stream.mux.com/playback1/270p.mp4'

    function httpClientReturning(contentLength: string): HttpSizeClient {
      return {
        head: vi.fn().mockResolvedValue(makeHeaders({ contentLength })),
        rangeGet: vi.fn()
      }
    }

    it('selects Downloads whatever their stored size', async () => {
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([])

      await runDownloadSizeBackfill({ apply: false, verify: true })

      expect(prismaMock.videoVariantDownload.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} })
      )
    })

    it('replaces a wrong positive size with the length the URL reports', async () => {
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([
        candidate({ id: 'd1', url: muxUrl, size: 13138402 })
      ] as any)
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await runDownloadSizeBackfill({
        apply: true,
        verify: true,
        httpClient: httpClientReturning('36614834')
      })

      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: { id: 'd1', url: muxUrl, size: 13138402 },
        data: { size: 36614834 }
      })
      expect(result.summary.applied).toBe(1)
      expect(result.records[0]).toMatchObject({
        priorSize: 13138402,
        verifiedSize: 36614834,
        outcome: 'applied'
      })
    })

    it('counts a correct size as unchanged without writing or auditing it', async () => {
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([
        candidate({ id: 'd1', url: muxUrl, size: 36614834 })
      ] as any)

      const result = await runDownloadSizeBackfill({
        apply: true,
        verify: true,
        httpClient: httpClientReturning('36614834')
      })

      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
      expect(result.summary.unchanged).toBe(1)
      expect(result.records).toEqual([])
    })

    it('checks a Mux row against the rendition filesize Mux reports, not the URL', async () => {
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([
        candidate({
          id: 'd1',
          url: muxUrl,
          size: 36617898,
          videoVariant: {
            muxVideoId: 'mux-video-1',
            muxVideo: { assetId: 'mux-asset-1' }
          }
        })
      ] as any)
      const httpClient = httpClientReturning('36614834')
      const muxAssetFetcher: MuxAssetFetcher = {
        getAsset: vi.fn().mockResolvedValue({
          playback_ids: [{ id: 'playback1' }],
          static_renditions: {
            files: [
              { resolution: '270p', filesize: '36617898', status: 'ready' }
            ]
          }
        })
      }

      const result = await runDownloadSizeBackfill({
        apply: true,
        verify: true,
        httpClient,
        muxAssetFetcher
      })

      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
      expect(httpClient.head).not.toHaveBeenCalled()
      expect(result.summary.unchanged).toBe(1)
    })

    it('trusts the URL over the linked R2 asset and requests a shared URL once', async () => {
      const url = 'https://api-media-core.jesusfilm.org/file_high.mp4'
      const shared = {
        url,
        size: 100,
        assetId: 'asset-1',
        asset: { contentLength: BigInt(100) }
      }
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([
        candidate({ id: 'd1', ...shared }),
        candidate({ id: 'd2', ...shared })
      ] as any)
      const httpClient = httpClientReturning('90')

      const result = await runDownloadSizeBackfill({
        apply: false,
        verify: true,
        httpClient
      })

      expect(result.records.map((r) => r.verifiedSize)).toEqual([90, 90])
      expect(result.summary.repairable).toBe(2)
      expect(httpClient.head).toHaveBeenCalledTimes(1)
    })

    it('leaves the stored size alone when the URL cannot be measured', async () => {
      prismaMock.videoVariantDownload.findMany.mockResolvedValue([
        candidate({ id: 'd1', url: muxUrl, size: 13138402 })
      ] as any)

      const result = await runDownloadSizeBackfill({
        apply: true,
        verify: true,
        httpClient: unreachableHttpClient()
      })

      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
      expect(result.records[0]).toMatchObject({
        outcome: 'skipped',
        errorCode: 'httpUnreachable'
      })
    })

    describe('rendition metadata', () => {
      const linkedToMux = {
        videoVariant: {
          muxVideoId: 'mux-video-1',
          muxVideo: { assetId: 'mux-asset-1' }
        }
      }
      const listed = {
        id: 'd1',
        url: muxUrl,
        size: 36617898,
        bitrate: 211000,
        height: 240,
        width: 426,
        ...linkedToMux
      }
      const rendition = {
        resolution: '270p',
        filesize: '36617898',
        status: 'ready',
        bitrate: 601234,
        height: 270,
        width: 480
      }

      function muxAssetFetcherReturning(
        files: Array<Record<string, unknown>>,
        playbackId = 'playback1'
      ): MuxAssetFetcher {
        return {
          getAsset: vi.fn().mockResolvedValue({
            playback_ids: [{ id: playbackId }],
            static_renditions: { files }
          })
        }
      }

      function storedRows(rows: DownloadCandidate[]): void {
        prismaMock.videoVariantDownload.findMany.mockResolvedValue(rows as any)
        prismaMock.videoVariantDownload.updateMany.mockResolvedValue({
          count: 1
        })
      }

      it('reads the stored bitrate, height and width', async () => {
        storedRows([])

        await runDownloadSizeBackfill({ apply: false, verify: true })

        expect(prismaMock.videoVariantDownload.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            select: expect.objectContaining({
              bitrate: true,
              height: true,
              width: true
            })
          })
        )
      })

      it('corrects bitrate, height and width when the size is already right', async () => {
        storedRows([candidate(listed)])

        const result = await runDownloadSizeBackfill({
          apply: true,
          verify: true,
          muxAssetFetcher: muxAssetFetcherReturning([rendition])
        })

        expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
          {
            where: {
              id: 'd1',
              url: muxUrl,
              size: 36617898,
              bitrate: 211000,
              height: 240,
              width: 426
            },
            data: { size: 36617898, bitrate: 601234, height: 270, width: 480 }
          }
        )
        expect(result.records).toEqual([
          {
            downloadId: 'd1',
            videoVariantId: 'variant-1',
            provider: 'mux',
            priorSize: 36617898,
            verifiedSize: 36617898,
            priorBitrate: 211000,
            verifiedBitrate: 601234,
            priorHeight: 240,
            verifiedHeight: 270,
            priorWidth: 426,
            verifiedWidth: 480,
            outcome: 'applied',
            errorCode: null
          }
        ])
        expect(result.summary.differingFields).toEqual({
          size: 0,
          bitrate: 1,
          height: 1,
          width: 1
        })
      })

      it.each(['bitrate', 'height', 'width'] as const)(
        'treats a row whose %s alone differs as repairable',
        async (field) => {
          storedRows([
            candidate({
              ...listed,
              bitrate: 601234,
              height: 270,
              width: 480,
              [field]: 1
            })
          ])

          const result = await runDownloadSizeBackfill({
            apply: false,
            verify: true,
            muxAssetFetcher: muxAssetFetcherReturning([rendition])
          })

          expect(result.summary.repairable).toBe(1)
          expect(result.summary.differingFields[field]).toBe(1)
          expect(
            prismaMock.videoVariantDownload.updateMany
          ).not.toHaveBeenCalled()
        }
      )

      it('leaves every row Mux processing would write unchanged', async () => {
        const muxAsset = {
          playback_ids: [{ id: 'playback1' }],
          static_renditions: {
            files: [
              rendition,
              {
                resolution: '480p',
                filesize: '70000000',
                status: 'ready',
                bitrate: 1100000,
                height: 480,
                width: 854
              }
            ]
          }
        }
        const written = previewMuxDownloadsFromAsset({
          variantId: 'variant-1',
          muxVideoAsset: muxAsset
        })
        storedRows(
          written.map((row) =>
            candidate({
              id: row.quality,
              url: row.url,
              size: row.size,
              bitrate: row.bitrate,
              height: row.height,
              width: row.width,
              ...linkedToMux
            })
          )
        )

        const result = await runDownloadSizeBackfill({
          apply: true,
          verify: true,
          muxAssetFetcher: { getAsset: vi.fn().mockResolvedValue(muxAsset) }
        })

        expect(written.length).toBeGreaterThan(1)
        expect(result.summary.unchanged).toBe(written.length)
        expect(
          prismaMock.videoVariantDownload.updateMany
        ).not.toHaveBeenCalled()
      })

      it.each([
        ['has no bitrate yet', [{ ...rendition, bitrate: 0 }]],
        ['has no height', [{ ...rendition, height: undefined }]],
        ['has no width', [{ ...rendition, width: undefined }]],
        [
          'is listed twice with different bitrates',
          [rendition, { ...rendition, bitrate: 700000 }]
        ]
      ])(
        'corrects only the size when the rendition %s',
        async (_case, files) => {
          storedRows([candidate({ ...listed, size: 100 })])

          const result = await runDownloadSizeBackfill({
            apply: true,
            verify: true,
            muxAssetFetcher: muxAssetFetcherReturning(files)
          })

          expect(
            prismaMock.videoVariantDownload.updateMany
          ).toHaveBeenCalledWith({
            where: { id: 'd1', url: muxUrl, size: 100 },
            data: { size: 36617898 }
          })
          expect(result.records[0]).not.toHaveProperty('verifiedBitrate')
        }
      )

      it('corrects only the size of a Mux row measured over HTTP', async () => {
        storedRows([candidate(listed)])

        await runDownloadSizeBackfill({
          apply: true,
          verify: true,
          httpClient: httpClientReturning('36614834'),
          muxAssetFetcher: muxAssetFetcherReturning([rendition], 'relinked')
        })

        expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
          {
            where: { id: 'd1', url: muxUrl, size: 36617898 },
            data: { size: 36614834 }
          }
        )
      })

      it('writes only the size outside verify mode', async () => {
        storedRows([candidate({ ...listed, size: null })])

        await runDownloadSizeBackfill({
          apply: true,
          muxAssetFetcher: muxAssetFetcherReturning([rendition])
        })

        expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
          {
            where: { id: 'd1', OR: [{ size: null }, { size: { lte: 0 } }] },
            data: { size: 36617898 }
          }
        )
      })
    })
  })

  it('applies optional filters for focused validation', async () => {
    prismaMock.videoVariantDownload.findMany.mockResolvedValue([])

    await runDownloadSizeBackfill({
      apply: false,
      filters: {
        downloadId: 'd1',
        videoVariantId: 'v1',
        provider: 'mux'
      }
    })

    expect(prismaMock.videoVariantDownload.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'd1',
          videoVariantId: 'v1',
          url: { startsWith: 'https://stream.mux.com/' }
        })
      })
    )
  })
})
