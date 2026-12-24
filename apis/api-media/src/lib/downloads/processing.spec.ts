import { vi } from 'vitest'

import { VideoVariantDownloadQuality } from '@core/prisma/media/client'

import { prismaMock } from '../../../test/prismaMock'

import {
  createDownloadsFromMuxAsset,
  downloadsReadyToStore,
  getHighestResolutionDownload,
  mapStaticResolutionTierToDownloadQuality,
  mapStaticResolutionTierToDownloadQualityWithFallback,
  qualityEnumToOrder
} from './processing'

describe('download processing utilities', () => {
  describe('mapStaticResolutionTierToDownloadQuality', () => {
    it('should map resolution tiers correctly', () => {
      expect(mapStaticResolutionTierToDownloadQuality('270p')).toBe(
        VideoVariantDownloadQuality.low
      )
      expect(mapStaticResolutionTierToDownloadQuality('360p')).toBe(
        VideoVariantDownloadQuality.sd
      )
      expect(mapStaticResolutionTierToDownloadQuality('720p')).toBe(
        VideoVariantDownloadQuality.high
      )
      expect(mapStaticResolutionTierToDownloadQuality('1080p')).toBe(
        VideoVariantDownloadQuality.fhd
      )
      expect(mapStaticResolutionTierToDownloadQuality('1440p')).toBe(
        VideoVariantDownloadQuality.qhd
      )
      expect(mapStaticResolutionTierToDownloadQuality('2160p')).toBe(
        VideoVariantDownloadQuality.uhd
      )
    })

    it('should return null for unmapped resolutions', () => {
      expect(mapStaticResolutionTierToDownloadQuality('480p' as any)).toBe(null)
      expect(mapStaticResolutionTierToDownloadQuality('1440p' as any)).toBe(
        VideoVariantDownloadQuality.qhd
      )
    })
  })

  describe('qualityEnumToOrder', () => {
    it('should have correct ordering values', () => {
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.distroLow]).toBe(0)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.distroSd]).toBe(1)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.distroHigh]).toBe(2)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.low]).toBe(3)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.sd]).toBe(4)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.high]).toBe(5)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.fhd]).toBe(6)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.qhd]).toBe(7)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.uhd]).toBe(8)
      expect(qualityEnumToOrder[VideoVariantDownloadQuality.highest]).toBe(9)
    })
  })

  describe('getHighestResolutionDownload', () => {
    it('should return the highest quality download', () => {
      const downloads = [
        {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.sd,
          url: 'test-url',
          version: 1,
          size: 100,
          height: 360,
          width: 640,
          bitrate: 800000
        },
        {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.fhd,
          url: 'test-url',
          version: 1,
          size: 200,
          height: 1080,
          width: 1920,
          bitrate: 2500000
        },
        {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.high,
          url: 'test-url',
          version: 1,
          size: 150,
          height: 720,
          width: 1280,
          bitrate: 1500000
        }
      ]

      const result = getHighestResolutionDownload(downloads)

      expect(result.quality).toBe(VideoVariantDownloadQuality.highest)
      expect(result.height).toBe(1080) // Should inherit from FHD (highest quality)
      expect(result.width).toBe(1920)
      expect(result.bitrate).toBe(2500000)
    })
  })

  describe('downloadsReadyToStore', () => {
    it('should return true when all files are ready', () => {
      const muxVideo = {
        static_renditions: {
          files: [
            { status: 'ready' },
            { status: 'ready' },
            { status: 'skipped' }
          ]
        }
      }

      expect(downloadsReadyToStore(muxVideo)).toBe(true)
    })

    it('should return true when files have mixed ready/skipped/errored status', () => {
      const muxVideo = {
        static_renditions: {
          files: [
            { status: 'ready' },
            { status: 'skipped' },
            { status: 'errored' }
          ]
        }
      }

      expect(downloadsReadyToStore(muxVideo)).toBe(true)
    })

    it('should return false when some files are still processing', () => {
      const muxVideo = {
        static_renditions: {
          files: [
            { status: 'ready' },
            { status: 'preparing' },
            { status: 'ready' }
          ]
        }
      }

      expect(downloadsReadyToStore(muxVideo)).toBe(false)
    })

    it('should return false when static_renditions is null', () => {
      const muxVideo = {
        static_renditions: null
      }

      expect(downloadsReadyToStore(muxVideo)).toBe(false)
    })

    it('should return false when files is null', () => {
      const muxVideo = {
        static_renditions: {
          files: null
        }
      }

      expect(downloadsReadyToStore(muxVideo)).toBe(false)
    })
  })

  describe('mapStaticResolutionTierToDownloadQualityWithFallback', () => {
    it('should return exact match when available', () => {
      const files = [
        { resolution: '360p', status: 'ready' },
        { resolution: '720p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '360p'
      )
      expect(result).toEqual({
        resolution: '360p',
        quality: VideoVariantDownloadQuality.sd
      })
    })

    it('should fallback to lower resolution for sd when 360p not available', () => {
      const files = [
        { resolution: '270p', status: 'ready' },
        { resolution: '480p', status: 'ready' },
        { resolution: '720p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '360p'
      )
      expect(result).toEqual({
        resolution: '270p',
        quality: VideoVariantDownloadQuality.sd
      })
    })

    it('should fallback to lower resolution for high when 720p not available', () => {
      const files = [
        { resolution: '270p', status: 'ready' },
        { resolution: '360p', status: 'ready' },
        { resolution: '480p', status: 'ready' },
        { resolution: '1080p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '720p'
      )
      expect(result).toEqual({
        resolution: '480p',
        quality: VideoVariantDownloadQuality.high
      })
    })

    it('should return null when no lower resolution available', () => {
      const files = [
        { resolution: '1080p', status: 'ready' },
        { resolution: '1440p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '360p'
      )
      expect(result).toBe(null)
    })

    it('should skip errored and skipped files', () => {
      const files = [
        { resolution: '270p', status: 'errored' },
        { resolution: '360p', status: 'skipped' },
        { resolution: '480p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '720p'
      )
      expect(result).toEqual({
        resolution: '480p',
        quality: VideoVariantDownloadQuality.high
      })
    })

    it('should return null for non-sd/high target resolutions', () => {
      const files = [
        { resolution: '270p', status: 'ready' },
        { resolution: '480p', status: 'ready' }
      ]

      const result = mapStaticResolutionTierToDownloadQualityWithFallback(
        files,
        '1080p'
      )
      expect(result).toBe(null)
    })
  })

  describe('createDownloadsFromMuxAsset', () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('should create downloads successfully', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            },
            {
              resolution: '360p',
              status: 'ready',
              filesize: '52428800',
              height: 360,
              width: 640,
              bitrate: 800000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(3) // 2 quality downloads + 1 highest
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(3)

      // Check first download (720p)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.high,
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          version: 1,
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000
        }
      })

      // Check second download (360p)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.sd,
          url: 'https://stream.mux.com/test-playback-id/360p.mp4',
          version: 1,
          size: 52428800,
          height: 360,
          width: 640,
          bitrate: 800000
        }
      })

      // Check highest quality download
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.highest,
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          version: 1,
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000
        }
      })
    })

    it('should return 0 when no static renditions files', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: null
        }
      }

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
    })

    it('should return 0 when no playback ID', async () => {
      const muxVideoAsset = {
        playback_ids: [],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
    })

    it('should skip files with unmapped resolutions', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            },
            {
              resolution: '480p', // Unmapped resolution
              status: 'ready',
              filesize: '100000000',
              height: 480,
              width: 854,
              bitrate: 1000000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(2) // 1 valid download + 1 highest
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(2)
    })

    it('should refresh existing Mux downloads instead of skipping duplicates', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 0,
          height: 720,
          width: 1280,
          bitrate: 0,
          version: 0,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
        .mockResolvedValueOnce({
          id: 'existing-highest-download',
          quality: VideoVariantDownloadQuality.highest,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 0,
          height: 720,
          width: 1280,
          bitrate: 0,
          version: 0,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-high-download',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4'
        },
        data: expect.objectContaining({
          quality: VideoVariantDownloadQuality.high,
          size: 157286400,
          bitrate: 2500000
        })
      })
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-highest-download',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4'
        },
        data: expect.objectContaining({
          quality: VideoVariantDownloadQuality.highest,
          size: 157286400,
          bitrate: 2500000
        })
      })
    })

    it('should not overwrite an existing download version greater than 1 during metadata refresh', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 0,
          height: 720,
          width: 1280,
          bitrate: 0,
          version: 3,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
        .mockResolvedValueOnce({
          id: 'existing-highest-download',
          quality: VideoVariantDownloadQuality.highest,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 0,
          height: 720,
          width: 1280,
          bitrate: 0,
          version: 5,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-high-download',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4'
        },
        data: expect.not.objectContaining({
          version: expect.anything()
        })
      })
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-highest-download',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4'
        },
        data: expect.not.objectContaining({
          version: expect.anything()
        })
      })
    })

    it('should preserve existing Mux downloads when metadata is already populated', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000,
          version: 1,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
        .mockResolvedValueOnce({
          id: 'existing-highest-download',
          quality: VideoVariantDownloadQuality.highest,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000,
          version: 1,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    it('should correct a populated Mux download whose size was copied from another file', async () => {
      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-low-download',
        quality: VideoVariantDownloadQuality.low,
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/test-playback-id/270p.mp4',
        size: 13138402,
        height: 240,
        width: 426,
        bitrate: 211000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset: {
          playback_ids: [{ id: 'test-playback-id' }],
          static_renditions: {
            files: [
              {
                resolution: '270p',
                status: 'ready',
                filesize: '36617898',
                height: 270,
                width: 480,
                bitrate: 600184
              }
            ]
          }
        }
      })

      expect(result).toBeGreaterThan(0)
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-low-download',
          url: 'https://stream.mux.com/test-playback-id/270p.mp4'
        },
        data: expect.objectContaining({
          quality: VideoVariantDownloadQuality.low,
          size: 36617898,
          height: 270,
          width: 480,
          bitrate: 600184
        })
      })
    })

    it('should correct a Mux download whose size is right but whose bitrate and dimensions were copied from another file', async () => {
      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-low-download',
        quality: VideoVariantDownloadQuality.low,
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/test-playback-id/270p.mp4',
        size: 36617898,
        height: 240,
        width: 426,
        bitrate: 211000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset: {
          playback_ids: [{ id: 'test-playback-id' }],
          static_renditions: {
            files: [
              {
                resolution: '270p',
                status: 'ready',
                filesize: '36617898',
                height: 270,
                width: 480,
                bitrate: 600184
              }
            ]
          }
        }
      })

      expect(result).toBeGreaterThan(0)
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-low-download',
          url: 'https://stream.mux.com/test-playback-id/270p.mp4'
        },
        data: expect.objectContaining({
          size: 36617898,
          height: 270,
          width: 480,
          bitrate: 600184
        })
      })
    })

    it.each([
      // A lone 270p rendition fills four rows: low, sd, high and highest.
      { name: 'height', stored: { height: 240, width: 480 }, updates: 4 },
      { name: 'width', stored: { height: 270, width: 426 }, updates: 4 },
      { name: 'neither', stored: { height: 270, width: 480 }, updates: 0 }
    ])(
      'should compare stored dimensions with the rendition when $name differs',
      async ({ stored, updates }) => {
        prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
          id: 'existing-low-download',
          quality: VideoVariantDownloadQuality.low,
          videoVariantId: 'variant-1',
          url: 'https://stream.mux.com/test-playback-id/270p.mp4',
          size: 36617898,
          ...stored,
          bitrate: 600184,
          version: 1,
          assetId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.videoVariantDownload.updateMany.mockResolvedValue({
          count: 1
        })

        await createDownloadsFromMuxAsset({
          variantId: 'variant-1',
          muxVideoAsset: {
            playback_ids: [{ id: 'test-playback-id' }],
            static_renditions: {
              files: [
                {
                  resolution: '270p',
                  status: 'ready',
                  filesize: '36617898',
                  height: 270,
                  width: 480,
                  bitrate: 600184
                }
              ]
            }
          }
        })

        expect(
          prismaMock.videoVariantDownload.updateMany
        ).toHaveBeenCalledTimes(updates)
      }
    )

    it('should keep stored dimensions when Mux does not report them', async () => {
      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-low-download',
        quality: VideoVariantDownloadQuality.low,
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/test-playback-id/270p.mp4',
        size: 36617898,
        height: 270,
        width: 480,
        bitrate: 600184,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })

      await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset: {
          playback_ids: [{ id: 'test-playback-id' }],
          static_renditions: {
            files: [
              {
                resolution: '270p',
                status: 'ready',
                filesize: '36617898',
                bitrate: 600184
              }
            ]
          }
        }
      })

      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    it('should not count a refresh whose row URL was changed after it was read', async () => {
      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-low-download',
        quality: VideoVariantDownloadQuality.low,
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/test-playback-id/270p.mp4',
        size: 0,
        height: 270,
        width: 480,
        bitrate: 0,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 0 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset: {
          playback_ids: [{ id: 'test-playback-id' }],
          static_renditions: {
            files: [
              {
                resolution: '270p',
                status: 'ready',
                filesize: '36617898',
                height: 270,
                width: 480,
                bitrate: 600184
              }
            ]
          }
        }
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'existing-low-download',
            url: 'https://stream.mux.com/test-playback-id/270p.mp4'
          }
        })
      )
    })

    it('should repoint populated downloads left on a previous Mux asset after a re-upload', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'new-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }
      const previousAssetDownload = {
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/old-playback-id/720p.mp4',
        size: 1048576,
        height: 720,
        width: 1280,
        bitrate: 500000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          ...previousAssetDownload,
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high
        })
        .mockResolvedValueOnce({
          ...previousAssetDownload,
          id: 'existing-highest-download',
          quality: VideoVariantDownloadQuality.highest
        })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      for (const id of [
        'existing-high-download',
        'existing-highest-download'
      ]) {
        expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
          {
            where: { id, url: previousAssetDownload.url },
            data: expect.objectContaining({
              url: 'https://stream.mux.com/new-playback-id/720p.mp4',
              size: 157286400,
              bitrate: 2500000
            })
          }
        )
      }
    })

    it('should repoint a Mux row when its selected rendition advances from a fallback to a direct match', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }
      const fallbackDownload = {
        videoVariantId: 'variant-1',
        url: 'https://stream.mux.com/test-playback-id/480p.mp4',
        size: 1048576,
        height: 480,
        width: 854,
        bitrate: 500000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          ...fallbackDownload,
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high
        })
        .mockResolvedValueOnce({
          ...fallbackDownload,
          id: 'existing-highest-download',
          quality: VideoVariantDownloadQuality.highest
        })
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      for (const id of [
        'existing-high-download',
        'existing-highest-download'
      ]) {
        expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith(
          {
            where: { id, url: fallbackDownload.url },
            data: expect.objectContaining({
              url: 'https://stream.mux.com/test-playback-id/720p.mp4',
              size: 157286400,
              bitrate: 2500000
            })
          }
        )
      }
    })

    it('should remove qualities a previous Mux asset had that the current asset does not produce', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'new-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique.mockResolvedValue(null)
      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)
      prismaMock.videoVariantDownload.deleteMany.mockResolvedValue({
        count: 1
      })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(3)
      expect(prismaMock.videoVariantDownload.deleteMany).toHaveBeenCalledWith({
        where: {
          videoVariantId: 'variant-1',
          quality: {
            notIn: [
              VideoVariantDownloadQuality.high,
              VideoVariantDownloadQuality.highest,
              VideoVariantDownloadQuality.distroLow,
              VideoVariantDownloadQuality.distroSd,
              VideoVariantDownloadQuality.distroHigh
            ]
          },
          url: { startsWith: 'https://stream.mux.com/' },
          OR: [
            {
              NOT: {
                url: { startsWith: 'https://stream.mux.com/new-playback-id/' }
              }
            },
            { url: { in: [] } }
          ]
        }
      })
    })

    it('should remove current-asset rows whose rendition errored or was skipped', async () => {
      prismaMock.videoVariantDownload.findUnique.mockResolvedValue(null)
      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)
      prismaMock.videoVariantDownload.deleteMany.mockResolvedValue({ count: 1 })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset: {
          playback_ids: [{ id: 'test-playback-id' }],
          static_renditions: {
            files: [
              {
                resolution: '720p',
                status: 'ready',
                filesize: '157286400',
                height: 720,
                width: 1280,
                bitrate: 2500000
              },
              { resolution: '270p', status: 'errored' },
              { resolution: '1080p', status: 'skipped' }
            ]
          }
        }
      })

      expect(result).toBe(3)
      expect(prismaMock.videoVariantDownload.deleteMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          OR: [
            {
              NOT: {
                url: { startsWith: 'https://stream.mux.com/test-playback-id/' }
              }
            },
            {
              url: {
                in: [
                  'https://stream.mux.com/test-playback-id/270p.mp4',
                  'https://stream.mux.com/test-playback-id/1080p.mp4'
                ]
              }
            }
          ]
        })
      })
    })

    it('should defer removing a previous-asset row while another rendition still has incomplete metadata', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'new-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            },
            {
              resolution: '270p',
              status: 'ready',
              filesize: undefined,
              height: 270,
              width: 480,
              bitrate: 400000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique.mockResolvedValue(null)
      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      // high + highest only; low is omitted because 270p's metadata hasn't
      // propagated yet, not because the current asset lacks it.
      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.deleteMany).not.toHaveBeenCalled()
    })

    it('replaces an existing non-Mux download for the same quality with the Mux-hosted one', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique
        .mockResolvedValueOnce({
          id: 'existing-high-download',
          quality: VideoVariantDownloadQuality.high,
          videoVariantId: 'variant-1',
          // A legacy origin-server URL predating the Mux migration -- not a
          // distro* row (those are a separate quality enum, untouched here).
          url: 'https://api-media-core.jesusfilm.org/download.mp4',
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000,
          version: 1,
          // Legacy rows can carry an assetId from the pre-Mux R2 migration
          // (download-migrate-r2.ts) -- it must not survive the replacement.
          assetId: 'r2-asset-1',
          createdAt: new Date(),
          updatedAt: new Date()
        })
        .mockResolvedValueOnce(null)
      prismaMock.videoVariantDownload.updateMany.mockResolvedValue({ count: 1 })
      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'existing-high-download',
          url: 'https://api-media-core.jesusfilm.org/download.mp4'
        },
        data: expect.objectContaining({
          quality: VideoVariantDownloadQuality.high,
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          assetId: null
        })
      })
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(1)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          quality: VideoVariantDownloadQuality.highest
        })
      })
    })

    it('does not treat a URL that merely contains the legacy host as a substring as legacy', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-high-download',
        quality: VideoVariantDownloadQuality.high,
        videoVariantId: 'variant-1',
        // Not actually hosted on the legacy origin -- the host name only
        // contains it as a substring, e.g. in a path segment.
        url: 'https://attacker.example.com/api-media-core.jesusfilm.org/download.mp4',
        size: 157286400,
        height: 720,
        width: 1280,
        bitrate: 2500000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    it('does not overwrite a complete non-Mux, non-legacy download (e.g. a publisher-curated URL)', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-high-download',
        quality: VideoVariantDownloadQuality.high,
        videoVariantId: 'variant-1',
        url: 'https://publisher-curated.example.com/download.mp4',
        size: 157286400,
        height: 720,
        width: 1280,
        bitrate: 2500000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    it('does not overwrite a complete download whose URL cannot be parsed', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.findUnique.mockResolvedValue({
        id: 'existing-high-download',
        quality: VideoVariantDownloadQuality.high,
        videoVariantId: 'variant-1',
        url: 'not a url',
        size: 157286400,
        height: 720,
        width: 1280,
        bitrate: 2500000,
        version: 1,
        assetId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.updateMany).not.toHaveBeenCalled()
    })

    it('should handle other database errors', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.create
        .mockRejectedValueOnce(new Error('Database error'))
        .mockResolvedValueOnce({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(1) // Only 1 successful creation
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(2)
    })

    it('should use fallback resolution for sd when 360p not available', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '270p',
              status: 'ready',
              filesize: '26214400',
              height: 270,
              width: 480,
              bitrate: 400000
            },
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
            // Note: 360p is missing, should fallback to 270p for sd
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(4) // 270p (low) + 720p (high) + 270p (fallback sd) + highest
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(4)

      // Check fallback sd download (270p used as sd)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.sd,
          url: 'https://stream.mux.com/test-playback-id/270p.mp4',
          version: 1,
          size: 26214400,
          height: 270,
          width: 480,
          bitrate: 400000
        }
      })
    })

    it('should use fallback resolution for high when 720p not available', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '360p',
              status: 'ready',
              filesize: '52428800',
              height: 360,
              width: 640,
              bitrate: 800000
            },
            {
              resolution: '480p',
              status: 'ready',
              filesize: '78643200',
              height: 480,
              width: 854,
              bitrate: 1200000
            },
            {
              resolution: '1080p',
              status: 'ready',
              filesize: '314572800',
              height: 1080,
              width: 1920,
              bitrate: 5000000
            }
            // Note: 720p is missing, should fallback to 480p for high
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(4) // 360p (sd) + 480p (fallback high) + 1080p (fhd) + highest
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledTimes(4)

      // Check fallback high download (480p used as high)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.high,
          url: 'https://stream.mux.com/test-playback-id/480p.mp4',
          version: 1,
          size: 78643200,
          height: 480,
          width: 854,
          bitrate: 1200000
        }
      })
    })

    it('should skip a ready file with missing filesize instead of persisting a zero size', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: undefined,
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
    })

    it('should skip a ready file with filesize of "0" instead of persisting a zero size', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '0',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
    })

    it('should skip a ready file with missing or zero bitrate instead of persisting a zero bitrate', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 0
            }
          ]
        }
      }

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      expect(result).toBe(0)
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalled()
    })

    it('should skip only the file with bad metadata and still persist valid files', async () => {
      // 'low' (270p) has no fallback mechanism, so a bad-metadata 270p file
      // should simply be dropped without affecting the unrelated 720p file.
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '270p',
              status: 'ready',
              filesize: '0',
              height: 270,
              width: 480,
              bitrate: 0
            },
            {
              resolution: '720p',
              status: 'ready',
              filesize: '157286400',
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      // Only 720p (high) + highest (inherits from 720p, since 270p was invalid)
      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.high,
          url: 'https://stream.mux.com/test-playback-id/720p.mp4',
          version: 1,
          size: 157286400,
          height: 720,
          width: 1280,
          bitrate: 2500000
        }
      })
      expect(prismaMock.videoVariantDownload.create).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            quality: VideoVariantDownloadQuality.low
          })
        })
      )
    })

    it('should fall back to a lower valid resolution when the target resolution has bad metadata', async () => {
      const muxVideoAsset = {
        playback_ids: [{ id: 'test-playback-id' }],
        static_renditions: {
          files: [
            {
              resolution: '480p',
              status: 'ready',
              filesize: '78643200',
              height: 480,
              width: 854,
              bitrate: 1200000
            },
            {
              resolution: '720p',
              status: 'ready',
              filesize: undefined,
              height: 720,
              width: 1280,
              bitrate: 2500000
            }
          ]
        }
      }

      prismaMock.videoVariantDownload.create.mockResolvedValue({} as any)

      const result = await createDownloadsFromMuxAsset({
        variantId: 'variant-1',
        muxVideoAsset
      })

      // 480p (fallback high) + highest
      expect(result).toBe(2)
      expect(prismaMock.videoVariantDownload.create).toHaveBeenCalledWith({
        data: {
          videoVariantId: 'variant-1',
          quality: VideoVariantDownloadQuality.high,
          url: 'https://stream.mux.com/test-playback-id/480p.mp4',
          version: 1,
          size: 78643200,
          height: 480,
          width: 854,
          bitrate: 1200000
        }
      })
    })
  })
})
