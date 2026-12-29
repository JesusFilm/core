import { type Mock, vi } from 'vitest'

import { graphql } from '@core/shared/gql'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { queue as processVideoUploadsQueue } from '../../workers/processVideoUploads/queue'
import { createVideoFromUrl, getVideo } from '../mux/video/service'

vi.mock('../mux/video/service', async () => ({
  ...(await vi.importActual('../mux/video/service')),
  createVideoFromUrl: vi.fn().mockResolvedValue({ id: 'mux-asset-id' }),
  getMaxResolutionValue: vi.fn().mockReturnValue('2160p'),
  getVideo: vi.fn().mockResolvedValue({ status: 'processing' })
}))

vi.mock('../../workers/processVideoUploads/queue', () => ({
  queue: {
    add: vi.fn().mockResolvedValue({ id: 'job-id' }),
    getJob: vi.fn()
  }
}))

vi.mock('../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn()
}))

vi.mock('../../lib/videoCacheReset', () => ({
  videoCacheReset: vi.fn(),
  videoVariantCacheReset: vi.fn()
}))

vi.mock('../../lib/slack', () => ({
  notifyMediaSlackOfOperationFailure: vi.fn()
}))

describe('videoVariantUpload lifecycle API', () => {
  const publisherClient = getClient({
    headers: {
      authorization: 'token'
    },
    context: {
      currentRoles: ['publisher'],
      currentUser: {
        id: 'user-id'
      }
    }
  })

  beforeEach(() => {
    vi.clearAllMocks()
    ;(createVideoFromUrl as Mock).mockResolvedValue({ id: 'mux-asset-id' })
    ;(getVideo as Mock).mockResolvedValue({ status: 'processing' })
    ;(prismaMock.userMediaRole.findUnique as Mock).mockResolvedValue({
      id: 'role-id',
      userId: 'testUserId',
      roles: ['publisher']
    })
    ;(processVideoUploadsQueue.add as Mock).mockResolvedValue({ id: 'job-id' })
    ;(processVideoUploadsQueue.getJob as Mock).mockResolvedValue(undefined)
    prismaMock.videoVariantUpload.updateMany.mockResolvedValue({ count: 1 })
  })

  it('starts and records a durable upload row', async () => {
    const START_UPLOAD = graphql(`
      mutation StartVideoVariantUpload($input: VideoVariantUploadStartInput!) {
        videoVariantUploadStart(input: $input) {
          id
          source
          sourceKey
          status
          videoId
          edition
          languageId
          version
          published
          originalFilename
          contentType
          contentLength
          duration
          durationMs
          width
          height
          r2AssetId
        }
      }
    `)

    prismaMock.videoVariantUpload.create.mockResolvedValue({
      id: 'upload-id',
      source: 'videos-admin',
      sourceKey: 'trace-id',
      status: 'created',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: false,
      originalFilename: 'video.mp4',
      contentType: 'video/mp4',
      contentLength: BigInt(123),
      duration: 10,
      durationMs: 10000,
      width: 1920,
      height: 1080,
      r2AssetId: null,
      muxVideoId: null,
      videoVariantId: null,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date()
    } as any)

    const result = await publisherClient({
      document: START_UPLOAD,
      variables: {
        input: {
          source: 'videos-admin',
          sourceKey: 'trace-id',
          videoId: 'video-id',
          edition: 'base',
          languageId: '529',
          version: 1,
          published: false,
          originalFilename: 'video.mp4',
          contentType: 'video/mp4',
          contentLength: 123,
          duration: 10,
          durationMs: 10000,
          width: 1920,
          height: 1080
        }
      } as any
    })

    expect(result).toHaveProperty('data.videoVariantUploadStart', {
      id: 'upload-id',
      source: 'videos-admin',
      sourceKey: 'trace-id',
      status: 'created',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: false,
      originalFilename: 'video.mp4',
      contentType: 'video/mp4',
      contentLength: 123,
      duration: 10,
      durationMs: 10000,
      width: 1920,
      height: 1080,
      r2AssetId: null
    })
    expect(prismaMock.videoVariantUpload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: 'videos-admin',
          sourceKey: 'trace-id',
          status: 'created',
          published: false
        })
      })
    )
  })

  it('rejects an upload for a collection with no children', async () => {
    const START_UPLOAD = graphql(`
      mutation StartVideoVariantUploadForChildlessCollection(
        $input: VideoVariantUploadStartInput!
      ) {
        videoVariantUploadStart(input: $input) {
          id
        }
      }
    `)

    prismaMock.video.findUnique.mockResolvedValue({
      label: 'collection',
      childIds: []
    } as any)

    const result = await publisherClient({
      document: START_UPLOAD,
      variables: {
        input: {
          source: 'videos-admin',
          videoId: 'video-id',
          edition: 'base',
          languageId: '529',
          version: 1
        }
      } as any
    })

    expect(result).toHaveProperty('errors.0.extensions.code', 'BAD_USER_INPUT')
    expect(prismaMock.videoVariantUpload.create).not.toHaveBeenCalled()
  })

  it('marks an upload as R2 uploaded only when a linked R2 public URL exists', async () => {
    const MARK_R2_COMPLETE = graphql(`
      mutation MarkVideoVariantUploadR2Complete($id: ID!) {
        videoVariantUploadMarkR2Complete(id: $id) {
          id
          status
          errorMessage
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValue({
      id: 'upload-id',
      r2AssetId: 'r2-id',
      r2Asset: { id: 'r2-id', publicUrl: 'https://cdn.example.com/video.mp4' }
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({
      id: 'upload-id',
      status: 'r2Uploaded',
      errorMessage: null,
      source: 'videos-admin',
      sourceKey: null,
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: true,
      originalFilename: null,
      contentType: null,
      contentLength: null,
      duration: null,
      durationMs: null,
      width: null,
      height: null,
      r2AssetId: 'r2-id',
      muxVideoId: null,
      videoVariantId: null,
      createdAt: new Date(),
      updatedAt: new Date()
    } as any)

    const result = await publisherClient({
      document: MARK_R2_COMPLETE,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('data.videoVariantUploadMarkR2Complete', {
      id: 'upload-id',
      status: 'r2Uploaded',
      errorMessage: null
    })
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'upload-id' },
        data: { status: 'r2Uploaded', errorMessage: null }
      })
    )
  })

  it('queries uploads by video, language, edition, and status for admin', async () => {
    const UPLOADS_QUERY = graphql(`
      query VideoVariantUploads($input: VideoVariantUploadsFilter) {
        videoVariantUploads(input: $input) {
          id
          status
          videoId
          languageId
          edition
          muxNonStandardInputDetectedAt
        }
      }
    `)

    prismaMock.videoVariantUpload.findMany.mockResolvedValue([
      {
        id: 'upload-id',
        status: 'failed',
        videoId: 'video-id',
        languageId: '529',
        edition: 'base',
        muxNonStandardInputDetectedAt: null
      }
    ] as any)

    const result = await publisherClient({
      document: UPLOADS_QUERY,
      variables: {
        input: {
          status: 'failed',
          videoId: 'video-id',
          languageId: '529',
          edition: 'base'
        }
      } as any
    })

    expect(result).toHaveProperty('data.videoVariantUploads', [
      {
        id: 'upload-id',
        status: 'failed',
        videoId: 'video-id',
        languageId: '529',
        edition: 'base',
        muxNonStandardInputDetectedAt: null
      }
    ])
    expect(prismaMock.videoVariantUpload.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'failed',
          videoId: 'video-id',
          languageId: '529',
          edition: 'base'
        })
      })
    )
  })

  it('serializes upload timestamps as DateTime values', async () => {
    const UPLOADS_QUERY = graphql(`
      query VideoVariantUploads($input: VideoVariantUploadsFilter) {
        videoVariantUploads(input: $input) {
          id
          muxNonStandardInputDetectedAt
          createdAt
          updatedAt
        }
      }
    `)

    prismaMock.videoVariantUpload.findMany.mockResolvedValue([
      {
        id: 'upload-id',
        muxNonStandardInputDetectedAt: new Date('2026-06-18T00:15:00.000Z'),
        createdAt: new Date('2026-06-18T00:00:00.000Z'),
        updatedAt: new Date('2026-06-18T00:30:00.000Z')
      }
    ] as any)

    const result = await publisherClient({
      document: UPLOADS_QUERY,
      variables: {
        input: { videoId: 'video-id' }
      } as any
    })

    expect(result).toHaveProperty('data.videoVariantUploads', [
      {
        id: 'upload-id',
        muxNonStandardInputDetectedAt: '2026-06-18T00:15:00.000Z',
        createdAt: '2026-06-18T00:00:00.000Z',
        updatedAt: '2026-06-18T00:30:00.000Z'
      }
    ])
  })

  it('queries uploads by multiple statuses for admin recovery views', async () => {
    const UPLOADS_QUERY = graphql(`
      query VideoVariantUploads($input: VideoVariantUploadsFilter) {
        videoVariantUploads(input: $input) {
          id
          status
        }
      }
    `)

    prismaMock.videoVariantUpload.findMany.mockResolvedValue([
      { id: 'upload-id', status: 'failed' }
    ] as any)

    await publisherClient({
      document: UPLOADS_QUERY,
      variables: {
        input: {
          videoId: 'video-id',
          statuses: ['r2Uploaded', 'muxCreated', 'failed']
        }
      } as any
    })

    expect(prismaMock.videoVariantUpload.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['r2Uploaded', 'muxCreated', 'failed'] },
          videoId: 'video-id'
        })
      })
    )
  })

  it('creates Mux from a completed R2 asset and queues worker processing', async () => {
    const CREATE_MUX = graphql(`
      mutation CreateVideoVariantUploadMux($id: ID!) {
        videoVariantUploadCreateMux(id: $id) {
          id
          status
          muxVideoId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValueOnce({
      id: 'upload-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: null,
      r2AssetId: 'r2-id',
      r2Asset: {
        id: 'r2-id',
        publicUrl: 'https://cdn.example.com/video.mp4'
      }
    } as any)
    prismaMock.muxVideo.create.mockResolvedValue({
      id: 'mux-id',
      assetId: 'mux-asset-id'
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({
      id: 'upload-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      status: 'muxCreated'
    } as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    } as any)

    const result = await publisherClient({
      document: CREATE_MUX,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('data.videoVariantUploadCreateMux', {
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    })
    expect(createVideoFromUrl).toHaveBeenCalledWith(
      'https://cdn.example.com/video.mp4',
      false,
      '2160p',
      true
    )
    expect(prismaMock.muxVideo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetId: 'mux-asset-id',
        userId: 'testUserId',
        uploadUrl: 'https://cdn.example.com/video.mp4',
        uploadId: 'r2-id',
        downloadable: true
      })
    })
    expect(processVideoUploadsQueue.add).toHaveBeenCalledWith(
      'api-media-process-video-uploads-job',
      expect.objectContaining({
        uploadId: 'upload-id',
        muxVideoId: 'mux-id',
        videoId: 'video-id',
        languageId: '529'
      }),
      expect.objectContaining({ jobId: 'mux:mux-id' })
    )
  })

  it('links an existing Mux video to a completed upload and queues processing', async () => {
    const CREATE_MUX = graphql(`
      mutation LinkVideoVariantUploadMux($id: ID!, $muxVideoId: ID!) {
        videoVariantUploadCreateMux(id: $id, muxVideoId: $muxVideoId) {
          id
          status
          muxVideoId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValueOnce({
      id: 'upload-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: null,
      r2AssetId: 'r2-id',
      r2Asset: {
        id: 'r2-id',
        publicUrl: 'https://cdn.example.com/video.mp4'
      }
    } as any)
    prismaMock.muxVideo.findUnique.mockResolvedValue({
      id: 'mux-id',
      assetId: 'mux-asset-id'
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({
      id: 'upload-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      status: 'muxCreated'
    } as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    } as any)

    const result = await publisherClient({
      document: CREATE_MUX,
      variables: { id: 'upload-id', muxVideoId: 'mux-id' }
    })

    expect(result).toHaveProperty('data.videoVariantUploadCreateMux', {
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    })
    expect(createVideoFromUrl).not.toHaveBeenCalled()
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'muxCreated',
        muxVideoId: 'mux-id',
        errorMessage: null
      },
      include: { muxVideo: true }
    })
    expect(processVideoUploadsQueue.add).toHaveBeenCalledWith(
      'api-media-process-video-uploads-job',
      expect.objectContaining({ uploadId: 'upload-id', muxVideoId: 'mux-id' }),
      expect.objectContaining({ jobId: 'mux:mux-id' })
    )
  })

  it('resumes an R2-uploaded upload by creating Mux and queueing processing', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
          muxVideoId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique
      .mockResolvedValueOnce({
        id: 'upload-id',
        status: 'r2Uploaded',
        videoId: 'video-id',
        edition: 'base',
        languageId: '529',
        version: 1,
        originalFilename: 'video.mp4',
        durationMs: 10000,
        duration: 10,
        width: 1920,
        height: 1080,
        muxVideoId: null,
        muxVideo: null,
        r2AssetId: 'r2-id'
      } as any)
      .mockResolvedValueOnce({
        id: 'upload-id',
        status: 'r2Uploaded',
        videoId: 'video-id',
        edition: 'base',
        languageId: '529',
        version: 1,
        originalFilename: 'video.mp4',
        durationMs: 10000,
        duration: 10,
        width: 1920,
        height: 1080,
        muxVideoId: null,
        muxVideo: null,
        r2AssetId: 'r2-id',
        r2Asset: {
          id: 'r2-id',
          publicUrl: 'https://cdn.example.com/video.mp4'
        }
      } as any)
    prismaMock.muxVideo.create.mockResolvedValue({
      id: 'mux-id',
      assetId: 'mux-asset-id'
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({
      id: 'upload-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      status: 'muxCreated'
    } as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    } as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('data.videoVariantUploadResume', {
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    })
    expect(createVideoFromUrl).toHaveBeenCalledWith(
      'https://cdn.example.com/video.mp4',
      false,
      '2160p',
      true
    )
    expect(processVideoUploadsQueue.add).toHaveBeenCalledWith(
      'api-media-process-video-uploads-job',
      expect.objectContaining({ uploadId: 'upload-id', muxVideoId: 'mux-id' }),
      expect.objectContaining({ jobId: 'mux:mux-id' })
    )
  })

  it('resumes a failed upload without Mux by recreating Mux from linked R2', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
          muxVideoId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique
      .mockResolvedValueOnce({
        id: 'upload-id',
        status: 'failed',
        videoId: 'video-id',
        edition: 'base',
        languageId: '529',
        version: 1,
        originalFilename: 'video.mp4',
        durationMs: 10000,
        duration: 10,
        width: 1920,
        height: 1080,
        muxVideoId: null,
        muxVideo: null,
        r2AssetId: 'r2-id'
      } as any)
      .mockResolvedValueOnce({
        id: 'upload-id',
        status: 'failed',
        videoId: 'video-id',
        edition: 'base',
        languageId: '529',
        version: 1,
        originalFilename: 'video.mp4',
        durationMs: 10000,
        duration: 10,
        width: 1920,
        height: 1080,
        muxVideoId: null,
        muxVideo: null,
        r2AssetId: 'r2-id',
        r2Asset: {
          id: 'r2-id',
          publicUrl: 'https://cdn.example.com/video.mp4'
        }
      } as any)
    prismaMock.muxVideo.create.mockResolvedValue({ id: 'mux-id' } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080
    } as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      muxVideoId: 'mux-id'
    } as any)

    await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(prismaMock.muxVideo.create).toHaveBeenCalled()
    expect(processVideoUploadsQueue.add).toHaveBeenCalled()
  })

  it('marks upload failed when re-queueing an existing Mux upload fails', async () => {
    const CREATE_MUX = graphql(`
      mutation CreateVideoVariantUploadMux($id: ID!) {
        videoVariantUploadCreateMux(id: $id) {
          id
          status
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValue({
      id: 'upload-id',
      status: 'muxCreated',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      originalFilename: 'video.mp4',
      durationMs: null,
      duration: null,
      width: null,
      height: null,
      muxVideoId: 'mux-id',
      r2AssetId: 'r2-id',
      r2Asset: {
        id: 'r2-id',
        publicUrl: 'https://cdn.example.com/video.mp4'
      }
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({} as any)

    const result = await publisherClient({
      document: CREATE_MUX,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('errors')
    expect(processVideoUploadsQueue.add).not.toHaveBeenCalled()
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'failed',
        errorMessage: 'Upload is missing required metadata'
      }
    })
  })

  it('marks upload failed when resume re-queue fails after muxCreated reset', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValue({
      id: 'upload-id',
      status: 'failed',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: true,
      originalFilename: 'video.mp4',
      durationMs: null,
      duration: null,
      width: null,
      height: null,
      muxVideoId: 'mux-id',
      muxVideo: {
        id: 'mux-id',
        readyToStream: false,
        playbackId: null
      }
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({} as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('errors')
    expect(processVideoUploadsQueue.add).not.toHaveBeenCalled()
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: { status: 'muxCreated', errorMessage: null }
    })
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'failed',
        errorMessage: 'Upload is missing required metadata'
      }
    })
  })

  it('marks an existing Mux upload failed when retry finds an invalid Mux asset', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
          errorMessage
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValueOnce({
      id: 'upload-id',
      status: 'muxCreated',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: true,
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      muxVideo: {
        id: 'mux-id',
        assetId: 'invalid-asset-id',
        readyToStream: false,
        playbackId: null
      }
    } as any)
    ;(getVideo as Mock).mockRejectedValue(
      new Error(
        '400 {"error":{"type":"invalid_parameters","messages":["Failed to parse ID"]}}'
      )
    )
    prismaMock.videoVariantUpload.update.mockResolvedValue({} as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'failed',
      errorMessage:
        'Mux asset lookup failed: 400 {"error":{"type":"invalid_parameters","messages":["Failed to parse ID"]}}'
    } as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(processVideoUploadsQueue.add).not.toHaveBeenCalled()
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'failed',
        errorMessage:
          'Mux asset lookup failed: 400 {"error":{"type":"invalid_parameters","messages":["Failed to parse ID"]}}'
      }
    })
    expect(result).toHaveProperty('data.videoVariantUploadResume', {
      id: 'upload-id',
      status: 'failed',
      errorMessage:
        'Mux asset lookup failed: 400 {"error":{"type":"invalid_parameters","messages":["Failed to parse ID"]}}'
    })
  })

  it('refreshes Mux status and finalizes when retry finds the asset is ready', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
          videoVariantId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValueOnce({
      id: 'upload-id',
      status: 'muxCreated',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: true,
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      muxVideo: {
        id: 'mux-id',
        assetId: 'mux-asset-id',
        readyToStream: false,
        playbackId: null
      }
    } as any)
    ;(getVideo as Mock).mockResolvedValue({
      id: 'mux-asset-id',
      status: 'ready',
      playback_ids: [{ id: 'playback-id' }],
      duration: 11.2
    })
    prismaMock.video.findUnique.mockResolvedValueOnce({
      slug: 'video-slug'
    } as any)
    prismaMock.video.findMany.mockResolvedValue([])
    prismaMock.$executeRaw.mockResolvedValue(1)
    prismaMock.videoVariant.findFirst.mockResolvedValue({
      id: 'variant-id',
      slug: 'video-slug/en'
    } as any)
    prismaMock.videoVariant.update.mockResolvedValue({
      id: 'variant-id'
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({} as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'variantCreated',
      videoVariantId: 'variant-id'
    } as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(getVideo).toHaveBeenCalledWith('mux-asset-id', false)
    expect(prismaMock.muxVideo.update).toHaveBeenCalledWith({
      where: { id: 'mux-id' },
      data: {
        playbackId: 'playback-id',
        readyToStream: true,
        duration: 12,
        downloadable: true
      }
    })
    expect(processVideoUploadsQueue.add).not.toHaveBeenCalled()
    expect(result).toHaveProperty('data.videoVariantUploadResume', {
      id: 'upload-id',
      status: 'variantCreated',
      videoVariantId: 'variant-id'
    })
    expect(prismaMock.$executeRaw).toHaveBeenCalledWith(
      expect.anything(),
      '529',
      'video-id',
      '529'
    )
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'variantCreated',
        videoVariantId: 'variant-id',
        errorMessage: null
      }
    })
  })

  it('resumes a ready Mux upload by creating the final video variant', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
          videoVariantId
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValueOnce({
      id: 'upload-id',
      status: 'muxCreated',
      videoId: 'video-id',
      edition: 'base',
      languageId: '529',
      version: 1,
      published: true,
      durationMs: 10000,
      duration: 10,
      width: 1920,
      height: 1080,
      muxVideoId: 'mux-id',
      muxVideo: {
        id: 'mux-id',
        readyToStream: true,
        playbackId: 'playback-id'
      }
    } as any)
    prismaMock.video.findUnique.mockResolvedValueOnce({
      slug: 'video-slug'
    } as any)
    prismaMock.video.findMany.mockResolvedValue([])
    prismaMock.$executeRaw.mockResolvedValue(1)
    prismaMock.videoVariant.findFirst.mockResolvedValue({
      id: 'variant-id',
      slug: 'video-slug/en'
    } as any)
    prismaMock.videoVariant.update.mockResolvedValue({
      id: 'variant-id'
    } as any)
    prismaMock.videoVariantUpload.update.mockResolvedValue({} as any)
    prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue({
      id: 'upload-id',
      status: 'variantCreated',
      videoVariantId: 'variant-id'
    } as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('data.videoVariantUploadResume', {
      id: 'upload-id',
      status: 'variantCreated',
      videoVariantId: 'variant-id'
    })
    expect(prismaMock.videoVariant.update).toHaveBeenCalledWith({
      where: { id: 'variant-id' },
      data: expect.objectContaining({ muxVideoId: 'mux-id' })
    })
    expect(prismaMock.$executeRaw).toHaveBeenCalledWith(
      expect.anything(),
      '529',
      'video-id',
      '529'
    )
    expect(prismaMock.videoVariantUpload.update).toHaveBeenCalledWith({
      where: { id: 'upload-id' },
      data: {
        status: 'variantCreated',
        videoVariantId: 'variant-id',
        errorMessage: null
      }
    })
  })

  it('rejects resume for uploads where the browser file upload did not complete', async () => {
    const RESUME_UPLOAD = graphql(`
      mutation ResumeVideoVariantUpload($id: ID!) {
        videoVariantUploadResume(id: $id) {
          id
          status
        }
      }
    `)

    prismaMock.videoVariantUpload.findUnique.mockResolvedValue({
      id: 'upload-id',
      status: 'r2Prepared',
      muxVideo: null
    } as any)

    const result = await publisherClient({
      document: RESUME_UPLOAD,
      variables: { id: 'upload-id' }
    })

    expect(result).toHaveProperty('data', null)
    expect((result as any).errors?.[0].message).toContain(
      'This upload cannot be resumed because the browser did not finish sending the file to R2'
    )
    expect(createVideoFromUrl).not.toHaveBeenCalled()
  })

  describe('clearing an unfinished upload', () => {
    const CLEAR_UPLOAD = graphql(`
      mutation ClearVideoVariantUpload(
        $id: ID!
        $discardCompletedFile: Boolean
      ) {
        videoVariantUploadClear(
          id: $id
          discardCompletedFile: $discardCompletedFile
        ) {
          id
        }
      }
    `)

    const MINUTE = 60 * 1000
    const HOUR = 60 * MINUTE

    function mockUpload({
      idleFor,
      ...overrides
    }: { idleFor: number } & Record<string, unknown>): { updatedAt: Date } {
      const upload = {
        id: 'upload-id',
        status: 'failed',
        clearedAt: null,
        muxVideoId: null,
        muxVideo: null,
        updatedAt: new Date(Date.now() - idleFor),
        ...overrides
      }
      prismaMock.videoVariantUpload.findUnique.mockResolvedValue(upload as any)
      prismaMock.videoVariantUpload.findUniqueOrThrow.mockResolvedValue(
        upload as any
      )
      return upload
    }

    const linkedMux = {
      muxVideoId: 'mux-id',
      muxVideo: {
        id: 'mux-id',
        assetId: 'mux-asset-id',
        readyToStream: false
      }
    }

    async function clear(discardCompletedFile?: boolean): Promise<any> {
      return await publisherClient({
        document: CLEAR_UPLOAD,
        variables: { id: 'upload-id', discardCompletedFile }
      })
    }

    function expectRefused(result: any, message: string): void {
      expect(result.errors?.[0].message).toContain(message)
      expect(prismaMock.videoVariantUpload.updateMany).not.toHaveBeenCalled()
    }

    it.each([
      ['created', 6 * HOUR],
      ['r2Prepared', 6 * HOUR],
      ['failed', 5 * MINUTE]
    ])(
      'marks a %s upload as cleared without deleting anything',
      async (status, idleFor) => {
        const { updatedAt } = mockUpload({ status, idleFor })

        const result = await clear()

        expect(result).toHaveProperty('data.videoVariantUploadClear', {
          id: 'upload-id'
        })
        expect(prismaMock.videoVariantUpload.updateMany).toHaveBeenCalledWith({
          where: { id: 'upload-id', clearedAt: null, status, updatedAt },
          data: {
            clearedAt: expect.any(Date),
            clearedByUserId: 'testUserId',
            updatedAt
          }
        })
        expect(prismaMock.videoVariantUpload.delete).not.toHaveBeenCalled()
        expect(prismaMock.videoVariant.delete).not.toHaveBeenCalled()
        expect(prismaMock.cloudflareR2.delete).not.toHaveBeenCalled()
        expect(prismaMock.muxVideo.delete).not.toHaveBeenCalled()
      }
    )

    it.each([
      ['created', 4 * HOUR],
      ['r2Prepared', 4 * HOUR],
      ['r2Uploaded', MINUTE],
      ['muxCreated', HOUR],
      ['muxReady', MINUTE],
      ['failed', MINUTE]
    ])(
      'refuses a %s upload that may still be in progress',
      async (status, idleFor) => {
        mockUpload({ status, idleFor })

        expectRefused(await clear(true), 'may still be in progress')
      }
    )

    it('refuses a finished upload', async () => {
      mockUpload({ status: 'variantCreated', idleFor: 24 * HOUR })

      expectRefused(await clear(true), 'finished')
    })

    it.each(['r2Uploaded', 'muxReady'])(
      'only clears a %s upload when discarding its file is confirmed',
      async (status) => {
        mockUpload({ status, idleFor: HOUR })

        expectRefused(await clear(), 'can still be finished')

        const result = await clear(true)

        expect(result).toHaveProperty('data.videoVariantUploadClear.id')
        expect(prismaMock.videoVariantUpload.updateMany).toHaveBeenCalledTimes(
          1
        )
      }
    )

    it.each(['active', 'waiting', 'delayed', 'prioritized'])(
      'refuses an upload whose processing job is %s',
      async (state) => {
        mockUpload({ idleFor: HOUR, ...linkedMux })
        ;(processVideoUploadsQueue.getJob as Mock).mockResolvedValue({
          getState: vi.fn().mockResolvedValue(state)
        })

        expectRefused(await clear(), 'still being processed')
        expect(processVideoUploadsQueue.getJob).toHaveBeenCalledWith(
          'mux:mux-id'
        )
      }
    )

    it('refuses an upload that Mux is still preparing', async () => {
      mockUpload({ idleFor: HOUR, ...linkedMux })
      ;(getVideo as Mock).mockResolvedValue({ status: 'preparing' })

      expectRefused(await clear(), 'still being processed')
    })

    it('refuses when Mux cannot be checked', async () => {
      mockUpload({ idleFor: HOUR, ...linkedMux })
      ;(getVideo as Mock).mockRejectedValue(new Error('socket hang up'))

      expectRefused(await clear(), 'Could not check')
    })

    it.each([
      [
        'errored',
        () => (getVideo as Mock).mockResolvedValue({ status: 'errored' })
      ],
      [
        'missing',
        () => (getVideo as Mock).mockRejectedValue(new Error('404 not_found'))
      ]
    ])(
      'clears a stuck muxCreated upload whose Mux asset is %s',
      async (_state, mockAsset) => {
        mockUpload({ status: 'muxCreated', idleFor: 3 * HOUR, ...linkedMux })
        ;(processVideoUploadsQueue.getJob as Mock).mockResolvedValue({
          getState: vi.fn().mockResolvedValue('failed')
        })
        mockAsset()

        const result = await clear()

        expect(result).toHaveProperty('data.videoVariantUploadClear.id')
        expect(prismaMock.videoVariantUpload.updateMany).toHaveBeenCalled()
      }
    )

    it('refuses a stuck muxCreated upload that Mux finished, so it can be retried', async () => {
      mockUpload({ status: 'muxCreated', idleFor: 3 * HOUR, ...linkedMux })
      ;(getVideo as Mock).mockResolvedValue({ status: 'ready' })

      expectRefused(await clear(true), 'Retry')
    })

    it('reports a conflict when the upload changes while being cleared', async () => {
      mockUpload({ idleFor: HOUR })
      prismaMock.videoVariantUpload.updateMany.mockResolvedValue({ count: 0 })

      const result = await clear()

      expect(result.errors?.[0].message).toContain('changed')
    })

    it('succeeds without writing again when the upload is already cleared', async () => {
      mockUpload({ idleFor: HOUR, clearedAt: new Date() })

      const result = await clear()

      expect(result).toHaveProperty('data.videoVariantUploadClear.id')
      expect(prismaMock.videoVariantUpload.updateMany).not.toHaveBeenCalled()
    })

    it('reports an unknown upload', async () => {
      prismaMock.videoVariantUpload.findUnique.mockResolvedValue(null)

      const result = await clear()

      expect(result).toHaveProperty('errors.0.extensions.code', 'NOT_FOUND')
    })

    it('is limited to publishers', async () => {
      ;(prismaMock.userMediaRole.findUnique as Mock).mockResolvedValue({
        id: 'role-id',
        userId: 'testUserId',
        roles: []
      })

      const result = await clear()

      expectRefused(result, 'Not authorized')
    })

    it('hides cleared uploads from the list', async () => {
      prismaMock.videoVariantUpload.findMany.mockResolvedValue([])

      await publisherClient({
        document: graphql(`
          query UnclearedVideoVariantUploads {
            videoVariantUploads {
              id
            }
          }
        `)
      })

      expect(prismaMock.videoVariantUpload.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ clearedAt: null })
        })
      )
    })

    it('reports when each upload becomes clearable', async () => {
      const updatedAt = new Date('2026-06-18T00:00:00.000Z')
      prismaMock.videoVariantUpload.findMany.mockResolvedValue([
        { id: 'sending', status: 'r2Prepared', updatedAt },
        { id: 'broken', status: 'failed', updatedAt },
        { id: 'done', status: 'variantCreated', updatedAt }
      ] as any)

      const result = await publisherClient({
        document: graphql(`
          query ClearableVideoVariantUploads {
            videoVariantUploads {
              id
              clearableAt
            }
          }
        `)
      })

      expect(result).toHaveProperty('data.videoVariantUploads', [
        { id: 'sending', clearableAt: '2026-06-18T05:00:00.000Z' },
        { id: 'broken', clearableAt: '2026-06-18T00:02:00.000Z' },
        { id: 'done', clearableAt: null }
      ])
    })

    it.each([
      [
        'resumed',
        graphql(`
          mutation ResumeClearedUpload($id: ID!) {
            videoVariantUploadResume(id: $id) {
              id
            }
          }
        `),
        { id: 'upload-id' }
      ],
      [
        'sent to Mux',
        graphql(`
          mutation CreateMuxForClearedUpload($id: ID!) {
            videoVariantUploadCreateMux(id: $id) {
              id
            }
          }
        `),
        { id: 'upload-id' }
      ],
      [
        'marked R2 prepared',
        graphql(`
          mutation PrepareClearedUpload($id: ID!, $r2AssetId: ID!) {
            videoVariantUploadMarkR2Prepared(id: $id, r2AssetId: $r2AssetId) {
              id
            }
          }
        `),
        { id: 'upload-id', r2AssetId: 'r2-id' }
      ],
      [
        'marked R2 complete',
        graphql(`
          mutation CompleteClearedUpload($id: ID!) {
            videoVariantUploadMarkR2Complete(id: $id) {
              id
            }
          }
        `),
        { id: 'upload-id' }
      ]
    ])('cannot be %s once cleared', async (_action, document, variables) => {
      mockUpload({
        idleFor: HOUR,
        clearedAt: new Date(),
        r2AssetId: 'r2-id',
        r2Asset: { publicUrl: 'https://cdn.example.com/video.mp4' }
      })
      prismaMock.videoVariantUpload.updateMany.mockResolvedValue({ count: 0 })

      const result: any = await publisherClient({
        document,
        variables
      } as Parameters<typeof publisherClient>[0])

      expect(result.errors?.[0].message).toContain('was cleared')
      expect(prismaMock.videoVariantUpload.updateMany).toHaveBeenCalledWith({
        where: { id: 'upload-id', clearedAt: null },
        data: { updatedAt: expect.any(Date) }
      })
      expect(prismaMock.videoVariantUpload.update).not.toHaveBeenCalled()
      expect(createVideoFromUrl).not.toHaveBeenCalled()
      expect(processVideoUploadsQueue.add).not.toHaveBeenCalled()
    })
  })
})
