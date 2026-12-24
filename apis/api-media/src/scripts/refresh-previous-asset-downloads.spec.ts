import { type Mock, vi } from 'vitest'

import { prismaMock } from '../../test/prismaMock'
import {
  createDownloadsFromMuxAsset,
  previewMuxDownloadsFromAsset
} from '../lib/downloads'
import { videoVariantCacheReset } from '../lib/videoCacheReset'
import { getVideo } from '../schema/mux/video/service'

import {
  parseVariantIdFilter,
  refreshPreviousAssetDownloads
} from './refresh-previous-asset-downloads'

vi.mock('../schema/mux/video/service', () => ({
  getVideo: vi.fn()
}))

vi.mock('../lib/downloads', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/downloads')>('../lib/downloads')
  return {
    ...actual,
    createDownloadsFromMuxAsset: vi.fn(),
    previewMuxDownloadsFromAsset: vi.fn()
  }
})

vi.mock('../lib/videoCacheReset', () => ({
  videoVariantCacheReset: vi.fn()
}))

const mockedGetVideo = getVideo as unknown as Mock
const mockedCreateDownloadsFromMuxAsset =
  createDownloadsFromMuxAsset as unknown as Mock
const mockedPreviewMuxDownloadsFromAsset =
  previewMuxDownloadsFromAsset as unknown as Mock
const mockedVideoVariantCacheReset = videoVariantCacheReset as unknown as Mock

const readyAsset = {
  status: 'ready',
  playback_ids: [{ id: 'current-playback-id' }],
  static_renditions: {
    files: [{ resolution: '720p', status: 'ready' }]
  }
}

describe('parseVariantIdFilter', () => {
  it('returns undefined when the variable is unset', () => {
    expect(parseVariantIdFilter(undefined)).toBeUndefined()
  })

  it('trims a set value', () => {
    expect(parseVariantIdFilter(' variant-1 ')).toBe('variant-1')
  })

  it.each(['', '   '])('throws when the variable is blank (%j)', (value) => {
    expect(() => parseVariantIdFilter(value)).toThrow(
      'REFRESH_DOWNLOADS_VARIANT_ID is set but blank'
    )
  })
})

describe('refreshPreviousAssetDownloads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.$queryRaw.mockResolvedValue([
      {
        variantId: 'variant-1',
        assetId: 'current-asset-id',
        playbackId: 'current-playback-id'
      }
    ])
    mockedGetVideo.mockResolvedValue(readyAsset)
    mockedPreviewMuxDownloadsFromAsset.mockReturnValue([])
  })

  it('changes nothing without --apply', async () => {
    const summary = await refreshPreviousAssetDownloads({
      apply: false,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 0 })
    expect(mockedGetVideo).toHaveBeenCalledWith('current-asset-id', false)
    expect(mockedPreviewMuxDownloadsFromAsset).toHaveBeenCalled()
    expect(mockedCreateDownloadsFromMuxAsset).not.toHaveBeenCalled()
    expect(mockedVideoVariantCacheReset).not.toHaveBeenCalled()
  })

  it('repoints downloads from the current asset and resets the cache with --apply', async () => {
    mockedCreateDownloadsFromMuxAsset.mockResolvedValue(2)

    const summary = await refreshPreviousAssetDownloads({
      apply: true,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 1, skipped: 0 })
    expect(mockedCreateDownloadsFromMuxAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'variant-1',
        muxVideoAsset: readyAsset
      })
    )
    expect(mockedVideoVariantCacheReset).toHaveBeenCalledWith('variant-1')
  })

  it('skips a variant whose Mux asset no longer streams the recorded playback ID', async () => {
    mockedGetVideo.mockResolvedValue({
      ...readyAsset,
      playback_ids: [{ id: 'another-playback-id' }]
    })

    const summary = await refreshPreviousAssetDownloads({
      apply: true,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 1 })
    expect(mockedCreateDownloadsFromMuxAsset).not.toHaveBeenCalled()
  })

  it('counts a variant as skipped when its Mux lookup fails and keeps going', async () => {
    mockedGetVideo.mockRejectedValue(new Error('mux unavailable'))

    const summary = await refreshPreviousAssetDownloads({
      apply: true,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 1 })
    expect(mockedCreateDownloadsFromMuxAsset).not.toHaveBeenCalled()
  })

  it('does not reset the cache when nothing changed', async () => {
    mockedCreateDownloadsFromMuxAsset.mockResolvedValue(0)

    const summary = await refreshPreviousAssetDownloads({
      apply: true,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 0 })
    expect(mockedVideoVariantCacheReset).not.toHaveBeenCalled()
  })

  it('selects variants on a previous Mux asset by default', async () => {
    await refreshPreviousAssetDownloads({ apply: false, delayMs: 0 })

    const sql = (
      prismaMock.$queryRaw.mock.calls[0][0] as TemplateStringsArray
    ).join('?')
    expect(sql).toContain('NOT LIKE')
    expect(sql).not.toContain('distroLow')
  })

  it('selects variants whose Mux downloads carry a distro download bitrate with copiedMetadata', async () => {
    mockedCreateDownloadsFromMuxAsset.mockResolvedValue(1)

    const summary = await refreshPreviousAssetDownloads({
      apply: true,
      copiedMetadata: true,
      delayMs: 0
    })

    const sql = (
      prismaMock.$queryRaw.mock.calls[0][0] as TemplateStringsArray
    ).join('?')
    expect(sql).toContain('distroLow')
    expect(sql).toContain('"bitrate" = d."bitrate"')
    expect(sql).not.toContain('NOT LIKE')
    expect(summary).toEqual({ found: 1, refreshed: 1, skipped: 0 })
    expect(mockedCreateDownloadsFromMuxAsset).toHaveBeenCalledWith(
      expect.objectContaining({ variantId: 'variant-1' })
    )
    expect(mockedVideoVariantCacheReset).toHaveBeenCalledWith('variant-1')
  })

  it('refreshes only the given variant when variantId is set', async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      {
        variantId: 'variant-1',
        assetId: 'current-asset-id',
        playbackId: 'current-playback-id'
      },
      {
        variantId: 'variant-2',
        assetId: 'other-asset-id',
        playbackId: 'other-playback-id'
      }
    ])

    const summary = await refreshPreviousAssetDownloads({
      apply: false,
      copiedMetadata: true,
      variantId: 'variant-2',
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 1 })
    expect(mockedGetVideo).toHaveBeenCalledTimes(1)
    expect(mockedGetVideo).toHaveBeenCalledWith('other-asset-id', false)
  })

  it('skips a variant whose asset is not ready to store downloads', async () => {
    mockedGetVideo.mockResolvedValue({ ...readyAsset, status: 'preparing' })

    const summary = await refreshPreviousAssetDownloads({
      apply: false,
      delayMs: 0
    })

    expect(summary).toEqual({ found: 1, refreshed: 0, skipped: 1 })
  })
})
