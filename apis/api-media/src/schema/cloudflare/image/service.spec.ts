import Cloudflare from 'cloudflare'
import clone from 'lodash/clone'
import sharp from 'sharp'
import { vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'

import {
  createImageByDirectUpload,
  createImageFromText,
  createImageFromUrl,
  deleteImage
} from './service'

const mockCloudflare = mockDeep<Cloudflare>()

vi.mock('cloudflare', () => ({
  __esModule: true,
  default: vi.fn(function () {
    return mockCloudflare
  })
}))

describe('ImageService', () => {
  const originalEnv = clone(process.env)

  beforeEach(() => {
    process.env = { ...originalEnv }
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf_account_id'
    process.env.CLOUDFLARE_IMAGES_TOKEN = 'cf_images_token'
  })

  afterEach(() => {
    process.env = originalEnv
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  describe('createImageByDirectUpload', () => {
    it('returns direct upload create response', async () => {
      mockCloudflare.images.v2.directUploads.create.mockResolvedValueOnce({
        id: '1',
        uploadURL: 'https://upload.com'
      })
      expect(await createImageByDirectUpload()).toEqual({
        id: '1',
        uploadURL: 'https://upload.com'
      })
      expect(
        mockCloudflare.images.v2.directUploads.create
      ).toHaveBeenCalledWith({
        account_id: 'cf_account_id',
        requireSignedURLs: false
      })
    })

    it('binds an MCP allocation to its existing identity without SDK retries or a transfer deadline override', async () => {
      mockCloudflare.images.v2.directUploads.create.mockResolvedValueOnce({
        id: 'stable-id',
        uploadURL: 'https://upload.imagedelivery.net/capability'
      })
      await createImageByDirectUpload('stable-id')
      expect(
        mockCloudflare.images.v2.directUploads.create
      ).toHaveBeenCalledWith(
        {
          account_id: 'cf_account_id',
          requireSignedURLs: false,
          id: 'stable-id'
        },
        { maxRetries: 0, timeout: 10000 }
      )
    })

    it('throws error when missing CLOUDFLARE_ACCOUNT_ID', async () => {
      delete process.env.CLOUDFLARE_ACCOUNT_ID
      await expect(createImageByDirectUpload()).rejects.toThrow(
        'Missing CLOUDFLARE_ACCOUNT_ID'
      )
    })

    it('throws error when missing CLOUDFLARE_IMAGES_TOKEN', async () => {
      delete process.env.CLOUDFLARE_IMAGES_TOKEN
      await expect(createImageByDirectUpload()).rejects.toThrow(
        'Missing CLOUDFLARE_IMAGES_TOKEN'
      )
    })
  })

  describe('createImageFromText', () => {
    it('sends a multipart prompt to FLUX and uploads the decoded image', async () => {
      const imageBytes = await sharp({
        create: { width: 4, height: 3, channels: 3, background: 'red' }
      })
        .jpeg()
        .toBuffer()
      const fetcher = vi.fn().mockResolvedValue(
        Response.json({
          success: true,
          result: { image: imageBytes.toString('base64') }
        })
      )
      vi.stubGlobal('fetch', fetcher)
      mockCloudflare.images.v1.create.mockResolvedValueOnce({ id: '1' })

      expect(await createImageFromText('test prompt')).toEqual({ id: '1' })

      const [url, options] = fetcher.mock.calls[0]
      expect(url).toBe(
        'https://api.cloudflare.com/client/v4/accounts/cf_account_id/ai/run/@cf/black-forest-labs/flux-2-klein-9b'
      )
      expect(options.headers).toEqual({
        Authorization: 'Bearer cf_images_token'
      })
      expect(options.body).toBeInstanceOf(FormData)
      expect(options.body.get('prompt')).toBe('test prompt')
      expect(options.redirect).toBe('error')
      expect(options.signal).toBeInstanceOf(AbortSignal)
      expect(fetcher).toHaveBeenCalledTimes(1)

      const [upload] = mockCloudflare.images.v1.create.mock.calls[0]
      expect(upload).toEqual({
        account_id: 'cf_account_id',
        requireSignedURLs: false,
        file: expect.any(File)
      })
      const file = upload.file as File
      expect(Buffer.from(await file.arrayBuffer())).toEqual(imageBytes)
    })

    it('does not upload when Workers AI returns no image', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(Response.json({ success: true, result: {} }))
      )

      await expect(createImageFromText('prompt')).rejects.toThrow(
        'Generation handoff unresolved'
      )
      expect(mockCloudflare.images.v1.create).not.toHaveBeenCalled()
    })

    it('does not upload a qualified provider refusal', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json(
            {
              success: false,
              errors: [{ code: 10000 }]
            },
            { status: 403 }
          )
        )
      )
      await expect(createImageFromText('prompt')).rejects.toThrow(
        'Image generation rejected'
      )
      expect(mockCloudflare.images.v1.create).not.toHaveBeenCalled()
    })

    it('throws error when missing CLOUDFLARE_ACCOUNT_ID', async () => {
      delete process.env.CLOUDFLARE_ACCOUNT_ID
      await expect(createImageFromText('prompt')).rejects.toThrow(
        'Missing CLOUDFLARE_ACCOUNT_ID'
      )
    })
  })

  describe('createImageFromUrl', () => {
    it('returns image', async () => {
      mockCloudflare.images.v1.create.mockResolvedValueOnce({
        id: '1'
      })
      expect(await createImageFromUrl('https://image.com')).toEqual({
        id: '1'
      })
      expect(mockCloudflare.images.v1.create).toHaveBeenCalledWith({
        account_id: 'cf_account_id',
        requireSignedURLs: false,
        url: 'https://image.com'
      })
    })

    it('throws error when missing CLOUDFLARE_ACCOUNT_ID', async () => {
      delete process.env.CLOUDFLARE_ACCOUNT_ID
      await expect(createImageFromUrl('https://image.com')).rejects.toThrow(
        'Missing CLOUDFLARE_ACCOUNT_ID'
      )
    })
  })

  describe('deleteImage', () => {
    it('accepts a confirmed missing provider image but preserves uncertain failures', async () => {
      mockCloudflare.images.v1.delete.mockRejectedValueOnce({ status: 404 })
      await expect(deleteImage('already-gone')).resolves.toBeUndefined()
      mockCloudflare.images.v1.delete.mockRejectedValueOnce(
        new Error('controlled network uncertainty')
      )
      await expect(deleteImage('unknown')).rejects.toThrow(
        'controlled network uncertainty'
      )
    })

    it('does not throw error', async () => {
      mockCloudflare.images.v1.delete.mockResolvedValueOnce({})
      expect(await deleteImage('1')).toEqual({})
      expect(mockCloudflare.images.v1.delete).toHaveBeenCalledWith('1', {
        account_id: 'cf_account_id'
      })
    })

    it('throws error when missing CLOUDFLARE_ACCOUNT_ID', async () => {
      delete process.env.CLOUDFLARE_ACCOUNT_ID
      await expect(deleteImage('1')).rejects.toThrow(
        'Missing CLOUDFLARE_ACCOUNT_ID'
      )
    })
  })
})
