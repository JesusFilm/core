import Mux from '@mux/mux-node'
import clone from 'lodash/clone'
import { type Mock, type MockInstance, type MockedClass, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'

import {
  createVideoByDirectUpload,
  createVideoFromUrl,
  deleteVideo,
  enableDownload,
  getMaxResolutionValue,
  getStaticRenditions,
  getUpload,
  getVideo,
  isValidMaxResolutionTier,
  isValidMuxGeneratedSubtitleLanguageCode
} from './service'

const mockMux = mockDeep<Mux>()

vi.mock('@mux/mux-node', () => ({
  __esModule: true,
  default: vi.fn(function () {
    return mockMux
  })
}))

describe('MuxVideoService', () => {
  const originalEnv = clone(process.env)
  const MockedMux = Mux as MockedClass<typeof Mux>

  beforeEach(() => {
    process.env = originalEnv
    process.env.MUX_ACCESS_TOKEN_ID = 'mux_access_token'
    process.env.MUX_SECRET_KEY = 'mux_secret_key'
    process.env.MUX_UGC_ACCESS_TOKEN_ID = 'mux_ugc_access_token'
    process.env.MUX_UGC_SECRET_KEY = 'mux_ugc_secret_key'
    process.env.CORS_ORIGIN = 'https://example.com'
    vi.clearAllMocks()
  })

  afterEach(() => {
    process.env = originalEnv
  })

  describe('createVideoByDirectUpload', () => {
    it('preserves ordinary UGC options for an MCP allocation while binding its stable identity', async () => {
      mockMux.video.uploads.create.mockResolvedValueOnce({
        id: 'upload',
        url: 'https://storage.googleapis.com/capability'
      } as never)
      await createVideoByDirectUpload(
        true,
        undefined,
        false,
        undefined,
        'stable-media-id'
      )
      expect(mockMux.video.uploads.create).toHaveBeenCalledWith(
        expect.objectContaining({
          cors_origin: process.env.CORS_ORIGIN,
          new_asset_settings: expect.objectContaining({
            passthrough: 'stable-media-id',
            encoding_tier: 'smart',
            playback_policy: ['public'],
            max_resolution_tier: '1080p'
          })
        }),
        { maxRetries: 0, timeout: 10000 }
      )
      expect(
        mockMux.video.uploads.create.mock.calls.at(-1)?.[0]
      ).not.toHaveProperty('timeout')
    })

    it('should create direct upload for publisher (non-user generated)', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'upload-id',
        url: 'https://upload.mux.com/video'
      } as any)

      const result = await createVideoByDirectUpload(false)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_access_token',
        tokenSecret: 'mux_secret_key'
      })
      expect(mockMux.video.uploads.create).toHaveBeenCalledWith({
        cors_origin: 'https://example.com',
        new_asset_settings: {
          encoding_tier: 'smart',
          playback_policy: ['public'],
          max_resolution_tier: undefined,
          static_renditions: [],
          inputs: []
        }
      })
      expect(result).toEqual({
        id: 'upload-id',
        uploadUrl: 'https://upload.mux.com/video'
      })
    })

    it('should create direct upload for user generated content', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'ugc-upload-id',
        url: 'https://upload.mux.com/ugc-video'
      } as any)

      const result = await createVideoByDirectUpload(true)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_ugc_access_token',
        tokenSecret: 'mux_ugc_secret_key'
      })
      expect(result).toEqual({
        id: 'ugc-upload-id',
        uploadUrl: 'https://upload.mux.com/ugc-video'
      })
    })

    it('should create downloadable video when downloadable=true', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'upload-id',
        url: 'https://upload.mux.com/video'
      } as any)

      await createVideoByDirectUpload(false, '1440p', true)

      expect(mockMux.video.uploads.create).toHaveBeenCalledWith({
        cors_origin: 'https://example.com',
        new_asset_settings: {
          encoding_tier: 'smart',
          playback_policy: ['public'],
          max_resolution_tier: '1440p',
          static_renditions: [
            { resolution: '270p' },
            { resolution: '360p' },
            { resolution: '480p' },
            { resolution: '720p' },
            { resolution: '1080p' },
            { resolution: '1440p' },
            { resolution: '2160p' }
          ],
          inputs: []
        }
      })
    })

    it('should throw error when missing CORS_ORIGIN', async () => {
      delete process.env.CORS_ORIGIN
      await expect(createVideoByDirectUpload(false)).rejects.toThrow(
        'Missing CORS_ORIGIN'
      )
    })

    it('should throw error when missing MUX_ACCESS_TOKEN_ID for publisher', async () => {
      delete process.env.MUX_ACCESS_TOKEN_ID
      await expect(createVideoByDirectUpload(false)).rejects.toThrow(
        'Missing MUX_ACCESS_TOKEN_ID'
      )
    })

    it('should throw error when missing MUX_SECRET_KEY for publisher', async () => {
      delete process.env.MUX_SECRET_KEY
      await expect(createVideoByDirectUpload(false)).rejects.toThrow(
        'Missing MUX_SECRET_KEY'
      )
    })

    it('should throw error when missing MUX_UGC_ACCESS_TOKEN_ID for UGC', async () => {
      delete process.env.MUX_UGC_ACCESS_TOKEN_ID
      await expect(createVideoByDirectUpload(true)).rejects.toThrow(
        'Missing MUX_UGC_ACCESS_TOKEN_ID'
      )
    })

    it('should throw error when missing MUX_UGC_SECRET_KEY for UGC', async () => {
      delete process.env.MUX_UGC_SECRET_KEY
      await expect(createVideoByDirectUpload(true)).rejects.toThrow(
        'Missing MUX_UGC_SECRET_KEY'
      )
    })

    it('should throw error when Mux response is missing id', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        url: 'https://upload.mux.com/video'
      } as any)

      await expect(createVideoByDirectUpload(false)).rejects.toThrow(
        "Couldn't get upload information from cloudflare"
      )
    })

    it('should throw error when Mux response is missing url', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'upload-id'
      } as any)

      await expect(createVideoByDirectUpload(false)).rejects.toThrow(
        "Couldn't get upload information from cloudflare"
      )
    })

    it('should create direct upload with generated subtitles when userGenerated is true', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'ugc-upload-id',
        url: 'https://upload.mux.com/ugc-video'
      } as any)

      const result = await createVideoByDirectUpload(true, undefined, false, {
        languageCode: 'en',
        languageName: 'English'
      })

      expect(mockMux.video.uploads.create).toHaveBeenCalledWith({
        cors_origin: 'https://example.com',
        new_asset_settings: {
          encoding_tier: 'premium',
          playback_policy: ['public'],
          max_resolution_tier: '1080p',
          static_renditions: [],
          inputs: [
            {
              generated_subtitles: [
                {
                  language_code: 'en',
                  name: 'English'
                }
              ]
            }
          ]
        }
      })
      expect(result).toEqual({
        id: 'ugc-upload-id',
        uploadUrl: 'https://upload.mux.com/ugc-video'
      })
    })

    it('should not generate subtitles when generateSubtitlesInput is provided but userGenerated is false', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'upload-id',
        url: 'https://upload.mux.com/video'
      } as any)

      await createVideoByDirectUpload(false, undefined, false, {
        languageCode: 'en',
        languageName: 'English'
      })

      expect(mockMux.video.uploads.create).toHaveBeenCalledWith({
        cors_origin: 'https://example.com',
        new_asset_settings: {
          encoding_tier: 'smart',
          playback_policy: ['public'],
          max_resolution_tier: undefined,
          static_renditions: [],
          inputs: []
        }
      })
    })

    it('should throw error when invalid language code is provided', async () => {
      await expect(
        createVideoByDirectUpload(true, undefined, false, {
          languageCode: 'invalid',
          languageName: 'Invalid'
        })
      ).rejects.toThrow('Invalid language code: invalid')
    })

    it('should accept null language code without error', async () => {
      ;(mockMux.video.uploads.create as Mock).mockResolvedValueOnce({
        id: 'upload-id',
        url: 'https://upload.mux.com/video'
      } as any)

      await createVideoByDirectUpload(true, undefined, false, null)

      expect(mockMux.video.uploads.create).toHaveBeenCalledWith({
        cors_origin: 'https://example.com',
        new_asset_settings: {
          encoding_tier: 'smart',
          playback_policy: ['public'],
          max_resolution_tier: '1080p',
          static_renditions: [],
          inputs: []
        }
      })
    })
  })

  describe('createVideoFromUrl', () => {
    it('should create video asset from URL for publisher', async () => {
      const mockAsset = { id: 'asset-id', status: 'ready' } as any
      ;(mockMux.video.assets.create as Mock).mockResolvedValueOnce(mockAsset)

      const result = await createVideoFromUrl(
        'https://example.com/video.mp4',
        false
      )

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_access_token',
        tokenSecret: 'mux_secret_key'
      })
      expect(mockMux.video.assets.create).toHaveBeenCalledWith({
        inputs: [{ url: 'https://example.com/video.mp4' }],
        encoding_tier: 'smart',
        playback_policy: ['public'],
        max_resolution_tier: undefined,
        static_renditions: []
      })
      expect(result).toBe(mockAsset)
    })

    it('should create video asset from URL for UGC', async () => {
      const mockAsset = { id: 'ugc-asset-id', status: 'ready' } as any
      ;(mockMux.video.assets.create as Mock).mockResolvedValueOnce(mockAsset)

      await createVideoFromUrl(
        'https://example.com/video.mp4',
        true,
        '2160p',
        true
      )

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_ugc_access_token',
        tokenSecret: 'mux_ugc_secret_key'
      })
      expect(mockMux.video.assets.create).toHaveBeenCalledWith({
        inputs: [{ url: 'https://example.com/video.mp4' }],
        encoding_tier: 'smart',
        playback_policy: ['public'],
        max_resolution_tier: '1080p',
        static_renditions: [
          { resolution: '270p' },
          { resolution: '360p' },
          { resolution: '480p' },
          { resolution: '720p' },
          { resolution: '1080p' },
          { resolution: '1440p' },
          { resolution: '2160p' }
        ]
      })
    })
  })

  describe('getVideo', () => {
    it('should retrieve video asset for publisher', async () => {
      const mockAsset = { id: 'asset-id', status: 'ready' } as any
      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getVideo('asset-id', false)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_access_token',
        tokenSecret: 'mux_secret_key'
      })
      expect(mockMux.video.assets.retrieve).toHaveBeenCalledWith('asset-id')
      expect(result).toBe(mockAsset)
    })

    it('should retrieve video asset for UGC', async () => {
      const mockAsset = { id: 'ugc-asset-id', status: 'ready' } as any
      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getVideo('ugc-asset-id', true)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_ugc_access_token',
        tokenSecret: 'mux_ugc_secret_key'
      })
      expect(result).toBe(mockAsset)
    })
  })

  describe('getUpload', () => {
    it('should retrieve upload for publisher', async () => {
      const mockUpload = { id: 'upload-id', asset_id: 'asset-id' } as any
      ;(mockMux.video.uploads.retrieve as Mock).mockResolvedValueOnce(
        mockUpload
      )

      const result = await getUpload('upload-id', false)

      expect(mockMux.video.uploads.retrieve).toHaveBeenCalledWith('upload-id')
      expect(result).toBe(mockUpload)
    })

    it('should retrieve upload for UGC', async () => {
      const mockUpload = {
        id: 'ugc-upload-id',
        asset_id: 'ugc-asset-id'
      } as any
      ;(mockMux.video.uploads.retrieve as Mock).mockResolvedValueOnce(
        mockUpload
      )

      const result = await getUpload('ugc-upload-id', true)

      expect(result).toBe(mockUpload)
    })
  })

  describe('deleteVideo', () => {
    it('distinguishes a missing provider asset from confirmed deletion and preserves uncertain failures', async () => {
      mockMux.video.assets.delete.mockRejectedValueOnce({ status: 404 })
      await expect(deleteVideo('already-gone', false)).resolves.toBe(false)
      mockMux.video.assets.delete.mockRejectedValueOnce(
        new Error('controlled network uncertainty')
      )
      await expect(deleteVideo('unknown', false)).rejects.toThrow(
        'controlled network uncertainty'
      )
    })

    it('should delete video asset for publisher', async () => {
      ;(mockMux.video.assets.delete as Mock).mockResolvedValueOnce(
        undefined as any
      )

      await expect(deleteVideo('asset-id', false)).resolves.toBe(true)

      expect(mockMux.video.assets.delete).toHaveBeenCalledWith('asset-id')
    })

    it('should delete video asset for UGC', async () => {
      ;(mockMux.video.assets.delete as Mock).mockResolvedValueOnce(
        undefined as any
      )

      await expect(deleteVideo('ugc-asset-id', true)).resolves.toBe(true)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_ugc_access_token',
        tokenSecret: 'mux_ugc_secret_key'
      })
      expect(mockMux.video.assets.delete).toHaveBeenCalledWith('ugc-asset-id')
    })
  })

  describe('enableDownload', () => {
    it('should enable download when resolution does not exist', async () => {
      const mockAsset = {
        id: 'asset-id',
        static_renditions: {
          files: [{ resolution: '720p' }, { resolution: '360p' }]
        }
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)
      ;(mockMux.post as Mock).mockResolvedValueOnce({} as any)

      await enableDownload('asset-id', false, '1080p')

      expect(mockMux.video.assets.retrieve).toHaveBeenCalledWith('asset-id')
      expect(mockMux.post).toHaveBeenCalledWith(
        '/video/v1/assets/asset-id/static-renditions',
        {
          body: { resolution: '1080p' }
        }
      )
    })

    it('should skip creating download when resolution already exists', async () => {
      const mockAsset = {
        id: 'asset-id',
        static_renditions: {
          files: [{ resolution: '1080p' }, { resolution: '720p' }]
        }
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      await enableDownload('asset-id', false, '1080p')

      expect(mockMux.video.assets.retrieve).toHaveBeenCalledWith('asset-id')
      expect(mockMux.post).not.toHaveBeenCalled()
    })

    it('should handle asset with no static renditions', async () => {
      const mockAsset = {
        id: 'asset-id',
        static_renditions: null
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)
      ;(mockMux.post as Mock).mockResolvedValueOnce({} as any)

      await enableDownload('asset-id', false, '1080p')

      expect(mockMux.post).toHaveBeenCalledWith(
        '/video/v1/assets/asset-id/static-renditions',
        {
          body: { resolution: '1080p' }
        }
      )
    })

    it('should handle asset with empty files array', async () => {
      const mockAsset = {
        id: 'asset-id',
        static_renditions: {
          files: []
        }
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)
      ;(mockMux.post as Mock).mockResolvedValueOnce({} as any)

      await enableDownload('asset-id', false, '1080p')

      expect(mockMux.post).toHaveBeenCalledWith(
        '/video/v1/assets/asset-id/static-renditions',
        {
          body: { resolution: '1080p' }
        }
      )
    })
  })

  describe('getStaticRenditions', () => {
    it('should retrieve static renditions for publisher', async () => {
      const mockStaticRenditions = {
        files: [
          {
            name: 'video_1080p.mp4',
            ext: 'mp4',
            height: 1080,
            width: 1920,
            bitrate: 5000000,
            filesize: '104857600',
            resolution: '1080p',
            status: 'ready'
          }
        ]
      }
      const mockAsset = {
        id: 'asset-id',
        static_renditions: mockStaticRenditions
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getStaticRenditions('asset-id', false)

      expect(mockMux.video.assets.retrieve).toHaveBeenCalledWith('asset-id')
      expect(result).toBe(mockStaticRenditions)
    })

    it('should retrieve static renditions for UGC', async () => {
      const mockStaticRenditions = {
        files: [
          {
            name: 'ugc_video_720p.mp4',
            ext: 'mp4',
            height: 720,
            width: 1280,
            resolution: '720p',
            status: 'ready'
          }
        ]
      }
      const mockAsset = {
        id: 'ugc-asset-id',
        static_renditions: mockStaticRenditions
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getStaticRenditions('ugc-asset-id', true)

      expect(MockedMux).toHaveBeenCalledWith({
        tokenId: 'mux_ugc_access_token',
        tokenSecret: 'mux_ugc_secret_key'
      })
      expect(result).toBe(mockStaticRenditions)
    })

    it('should return null static renditions when asset has none', async () => {
      const mockAsset = {
        id: 'asset-id',
        static_renditions: null
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getStaticRenditions('asset-id', false)

      expect(result).toBeNull()
    })

    it('should return undefined static renditions when not set', async () => {
      const mockAsset = {
        id: 'asset-id'
      } as any

      ;(mockMux.video.assets.retrieve as Mock).mockResolvedValueOnce(mockAsset)

      const result = await getStaticRenditions('asset-id', false)

      expect(result).toBeUndefined()
    })
  })

  describe('isValidMaxResolutionTier', () => {
    it('should return true for valid enum keys', () => {
      expect(isValidMaxResolutionTier('fhd')).toBe(true)
      expect(isValidMaxResolutionTier('qhd')).toBe(true)
      expect(isValidMaxResolutionTier('uhd')).toBe(true)
    })

    it('should return false for invalid enum keys', () => {
      expect(isValidMaxResolutionTier('invalid')).toBe(false)
      expect(isValidMaxResolutionTier('1080p')).toBe(false)
      expect(isValidMaxResolutionTier('')).toBe(false)
      expect(isValidMaxResolutionTier('HD')).toBe(false)
    })
  })

  describe('isValidMuxGeneratedSubtitleLanguageCode', () => {
    it('should return true for valid language codes', () => {
      expect(isValidMuxGeneratedSubtitleLanguageCode('en')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('es')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('it')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('pt')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('de')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('fr')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('pl')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('ru')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('nl')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('ca')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('tr')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('sv')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('uk')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('no')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('fi')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('sk')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('el')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('cs')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('hr')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('da')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('ro')).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode('bg')).toBe(true)
    })

    it('should return true for null or undefined values to account for not wanting to generate subtitles', () => {
      expect(isValidMuxGeneratedSubtitleLanguageCode(null)).toBe(true)
      expect(isValidMuxGeneratedSubtitleLanguageCode(undefined)).toBe(true)
    })

    it('should return false for invalid language codes', () => {
      expect(isValidMuxGeneratedSubtitleLanguageCode('invalid')).toBe(false)
      expect(isValidMuxGeneratedSubtitleLanguageCode('xyz')).toBe(false)
      expect(isValidMuxGeneratedSubtitleLanguageCode('EN')).toBe(false) // case sensitive
      expect(isValidMuxGeneratedSubtitleLanguageCode('en-US')).toBe(false) // only accepts base codes
      expect(isValidMuxGeneratedSubtitleLanguageCode('')).toBe(false)
      expect(isValidMuxGeneratedSubtitleLanguageCode('ja')).toBe(false) // not in the union
    })
  })

  describe('getMaxResolutionValue', () => {
    // Mock console.warn to test warning messages
    const originalWarn = console.warn
    let mockWarn: MockInstance

    beforeEach(() => {
      mockWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
      mockWarn.mockRestore()
    })

    afterAll(() => {
      console.warn = originalWarn
    })

    it('should return undefined for null or undefined input', () => {
      expect(getMaxResolutionValue(null)).toBeUndefined()
      expect(getMaxResolutionValue(undefined)).toBeUndefined()
    })

    it('should return correct enum values for valid keys', () => {
      expect(getMaxResolutionValue('fhd')).toBe('1080p')
      expect(getMaxResolutionValue('qhd')).toBe('1440p')
      expect(getMaxResolutionValue('uhd')).toBe('2160p')
    })

    it('should return fallback value and log warning for invalid keys', () => {
      const result = getMaxResolutionValue('invalid')

      expect(result).toBe('1080p') // fallback to fhd
      expect(mockWarn).toHaveBeenCalledWith(
        "Invalid maxResolution value: invalid. Falling back to 'fhd'."
      )
    })

    it('should handle empty string input', () => {
      const result = getMaxResolutionValue('')

      expect(result).toBeUndefined() // empty string is falsy, returns undefined
      expect(mockWarn).not.toHaveBeenCalled() // no warning for falsy values
    })

    it('should handle non-falsy invalid values', () => {
      const result = getMaxResolutionValue('1080p') // Mux value instead of enum key

      expect(result).toBe('1080p') // fallback to fhd
      expect(mockWarn).toHaveBeenCalledWith(
        "Invalid maxResolution value: 1080p. Falling back to 'fhd'."
      )
    })

    it('should return correct type signature', () => {
      const result = getMaxResolutionValue('fhd')
      // TypeScript type check - result should be "1080p" | "1440p" | "2160p" | undefined
      expect(typeof result).toBe('string')
      expect(['1080p', '1440p', '2160p'].includes(result!)).toBe(true)
    })
  })
})
