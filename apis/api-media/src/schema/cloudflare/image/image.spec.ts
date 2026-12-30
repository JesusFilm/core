import { createRequire } from 'node:module'

import { initContextCache } from '@pothos/core'
import { type Mocked, type MockedFunction, vi } from 'vitest'

import { CloudflareImage, ImageAspectRatio } from '@core/prisma/media/client'
import { graphql } from '@core/shared/gql'
import { readRequest } from '@core/yoga/mcp/readContract'

import { getClient } from '../../../../test/client'
import { journeysPrismaMock } from '../../../../test/journeysPrismaMock'
import { mockMediaAllocations } from '../../../../test/mediaAllocationMock'
import { prismaMock } from '../../../../test/prismaMock'
import { cloudflareUploadProvider } from '../../../lib/mcpImageProvider'
import type { McpUploadContext } from '../../../lib/mcpMediaUpload'
import { queue } from '../../../workers/processImageBlurhash/queue'
import { schema } from '../../index'

import {
  createImageByDirectUpload,
  createImageFromText,
  createImageFromUrl,
  deleteImage
} from './service'

vi.mock('../../../lib/mcpMediaUploadEvidence', async (original) => ({
  ...(await original<typeof import('../../../lib/mcpMediaUploadEvidence')>()),
  retainUploadObservation: vi.fn(async () => undefined)
}))

vi.mock('../../../workers/processImageBlurhash/queue', () => ({
  queue: {
    add: vi.fn().mockResolvedValue({ id: 'job-id' })
  }
}))

const mockedQueue = queue as Mocked<typeof queue>

const mockCreateImageByDirectUpload =
  createImageByDirectUpload as MockedFunction<typeof createImageByDirectUpload>
const mockCreateImageFromText = createImageFromText as MockedFunction<
  typeof createImageFromText
>
const mockCreateImageFromUrl = createImageFromUrl as MockedFunction<
  typeof createImageFromUrl
>

const mockDeleteImage = deleteImage as MockedFunction<typeof deleteImage>

vi.mock('./service', () => ({
  __esModule: true,
  createImageByDirectUpload: vi.fn(),
  createImageFromText: vi.fn(),
  createImageFromUrl: vi.fn(),
  deleteImage: vi.fn()
}))

describe('cloudflareImage', () => {
  const client = getClient()
  const authClient = getClient({
    headers: {
      authorization: 'token'
    },
    context: {
      currentUser: {
        id: 'userId'
      }
    }
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('queries', () => {
    describe('videoImages', () => {
      const VIDEO_IMAGES_QUERY = graphql(`
        query VideoImages {
          videoImages {
            id
            videoId
            aspectRatio
            url
            blurhash
          }
        }
      `)

      it('should return video images', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([
          {
            id: 'imageId',
            uploaded: true,
            userId: 'userId',
            uploadUrl: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            aspectRatio: null,
            videoId: 'videoId',
            blurhash: null,
            blurhashAttemptedAt: null,
            teamId: null,
            mcpUpload: null,
            isAi: null
          }
        ])
        const result = await client({ document: VIDEO_IMAGES_QUERY })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              videoId: { not: null },
              uploaded: true,
              updatedAt: undefined,
              aspectRatio: undefined
            },
            skip: 0,
            take: 100,
            orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }]
          })
        )
        expect(result).toHaveProperty('data.videoImages', [
          {
            id: 'imageId',
            videoId: 'videoId',
            aspectRatio: null,
            url: expect.any(String),
            blurhash: null
          }
        ])
      })

      it('should filter by videoId', async () => {
        const FILTERED_QUERY = graphql(`
          query VideoImagesFiltered {
            videoImages(where: { videoId: "specificVideoId" }) {
              id
            }
          }
        `)
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])
        await client({ document: FILTERED_QUERY })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              videoId: 'specificVideoId'
            })
          })
        )
      })
    })

    describe('videoImagesCount', () => {
      const VIDEO_IMAGES_COUNT_QUERY = graphql(`
        query VideoImagesCount {
          videoImagesCount
        }
      `)

      it('should return video images count', async () => {
        prismaMock.cloudflareImage.count.mockResolvedValue(5)
        const result = await client({ document: VIDEO_IMAGES_COUNT_QUERY })
        expect(prismaMock.cloudflareImage.count).toHaveBeenCalledWith({
          where: {
            videoId: { not: null },
            uploaded: true,
            updatedAt: undefined,
            aspectRatio: undefined
          }
        })
        expect(result).toHaveProperty('data.videoImagesCount', 5)
      })
    })

    describe('getMyCloudflareImages', () => {
      const GET_MY_CLOUDFLARE_IMAGES_QUERY = graphql(`
        query getMyCloudflareImages($offset: Int, $limit: Int, $isAi: Boolean) {
          getMyCloudflareImages(offset: $offset, limit: $limit, isAi: $isAi) {
            id
            uploadUrl
            userId
            aspectRatio
            url
            mobileCinematicHigh
            mobileCinematicLow
            mobileCinematicVeryLow
            thumbnail
            videoStill
            blurhash
            isAi
          }
        }
      `)

      it('should return cloudflare images', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([
          {
            id: 'testId',
            uploaded: true,
            userId: 'testUserId',
            uploadUrl: 'testUrl',
            createdAt: new Date(),
            updatedAt: new Date(),
            aspectRatio: ImageAspectRatio.hd,
            videoId: null,
            blurhash: 'testBlurhash',
            blurhashAttemptedAt: null,
            teamId: null,
            mcpUpload: null,
            isAi: null
          }
        ])
        const result = await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY
        })
        expect(result).toEqual({
          data: {
            getMyCloudflareImages: [
              {
                id: 'testId',
                uploadUrl: 'testUrl',
                userId: 'testUserId',
                aspectRatio: ImageAspectRatio.hd,
                url: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId`,
                mobileCinematicHigh: null,
                mobileCinematicLow: null,
                mobileCinematicVeryLow: null,
                thumbnail: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId/f=jpg,w=120,h=68,q=95`,
                videoStill: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId/f=jpg,w=1920,h=1080,q=95`,
                blurhash: 'testBlurhash',
                isAi: null
              }
            ]
          }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: { AND: [{ userId: 'testUserId' }, {}] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      it('should return cloudflare images with pagination', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([
          {
            id: 'testId',
            uploaded: true,
            userId: 'testUserId',
            uploadUrl: 'testUrl',
            createdAt: new Date(),
            updatedAt: new Date(),
            aspectRatio: ImageAspectRatio.banner,
            videoId: null,
            blurhash: null,
            blurhashAttemptedAt: null,
            teamId: null,
            mcpUpload: null,
            isAi: false
          }
        ])
        const result = await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY,
          variables: {
            offset: 0,
            limit: 10
          }
        })
        expect(result).toEqual({
          data: {
            getMyCloudflareImages: [
              {
                id: 'testId',
                uploadUrl: 'testUrl',
                userId: 'testUserId',
                aspectRatio: ImageAspectRatio.banner,
                url: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId`,
                mobileCinematicHigh: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId/f=jpg,w=1280,h=600,q=95`,
                mobileCinematicLow: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId/f=jpg,w=640,h=300,q=95`,
                mobileCinematicVeryLow: `https://imagedelivery.net/${
                  process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
                }/testId/f=webp,w=640,h=300,q=50`,
                thumbnail: null,
                videoStill: null,
                blurhash: null,
                isAi: false
              }
            ]
          }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: { AND: [{ userId: 'testUserId' }, {}] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 10,
          skip: 0
        })
      })

      it('should filter by isAi: true', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])
        await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY,
          variables: { isAi: true }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: { AND: [{ userId: 'testUserId' }, { isAi: true }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      // The Custom tab sends `isAi: false`. Historical uploads predate the isAi
      // column and are stored as null; `isAi = false` alone would exclude them
      // (NULL != false in SQL). The resolver matches false-or-null so they show.
      it('should match false-or-null (historical) rows when isAi is false', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])
        await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY,
          variables: { isAi: false }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: {
            AND: [
              { userId: 'testUserId' },
              { OR: [{ isAi: false }, { isAi: null }] }
            ]
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      it('should return a historical null-isAi upload under the Custom tab', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([
          {
            id: 'legacyId',
            uploaded: true,
            userId: 'testUserId',
            uploadUrl: 'testUrl',
            createdAt: new Date(),
            updatedAt: new Date(),
            aspectRatio: null,
            videoId: null,
            blurhash: null,
            blurhashAttemptedAt: null,
            teamId: null,
            mcpUpload: null,
            isAi: null
          }
        ])
        const result = (await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY,
          variables: { isAi: false }
        })) as { data: { getMyCloudflareImages: Array<{ id: string }> } }
        expect(result.data.getMyCloudflareImages).toEqual([
          expect.objectContaining({ id: 'legacyId', isAi: null })
        ])
      })

      it('should not filter by isAi when isAi arg is null', async () => {
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])
        await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_QUERY,
          variables: { isAi: null }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: { AND: [{ userId: 'testUserId' }, {}] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      const GET_MY_CLOUDFLARE_IMAGES_TEAM_QUERY = graphql(`
        query getMyCloudflareImagesTeam($teamId: ID, $isAi: Boolean) {
          getMyCloudflareImages(teamId: $teamId, isAi: $isAi) {
            id
          }
        }
      `)

      it('should return the merged personal + team result when caller is a member', async () => {
        journeysPrismaMock.userTeam.findUnique.mockResolvedValue({
          id: 'userTeamId'
        } as never)
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])

        await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_TEAM_QUERY,
          variables: { teamId: 'teamId' }
        })

        expect(journeysPrismaMock.userTeam.findUnique).toHaveBeenCalledWith({
          where: { teamId_userId: { teamId: 'teamId', userId: 'testUserId' } }
        })
        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: {
            AND: [{ OR: [{ userId: 'testUserId' }, { teamId: 'teamId' }] }, {}]
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      it('should still apply isAi alongside the merged team predicate', async () => {
        journeysPrismaMock.userTeam.findUnique.mockResolvedValue({
          id: 'userTeamId'
        } as never)
        prismaMock.cloudflareImage.findMany.mockResolvedValue([])

        await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_TEAM_QUERY,
          variables: { teamId: 'teamId', isAi: true }
        })

        expect(prismaMock.cloudflareImage.findMany).toHaveBeenCalledWith({
          where: {
            AND: [
              { OR: [{ userId: 'testUserId' }, { teamId: 'teamId' }] },
              { isAi: true }
            ]
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        })
      })

      it('should throw FORBIDDEN when caller is not a member of the team', async () => {
        journeysPrismaMock.userTeam.findUnique.mockResolvedValue(null)

        const result = (await authClient({
          document: GET_MY_CLOUDFLARE_IMAGES_TEAM_QUERY,
          variables: { teamId: 'teamId' }
        })) as {
          data: unknown
          errors?: { extensions?: { code?: string } }[]
        }

        expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
        expect(prismaMock.cloudflareImage.findMany).not.toHaveBeenCalled()
      })
    })

    describe('getMyCloudflareImage', () => {
      const GET_MY_CLOUDFLARE_IMAGE_QUERY = graphql(`
        query getMyCloudflareImage {
          getMyCloudflareImage(id: "testId") {
            id
            uploadUrl
            userId
            aspectRatio
          }
        }
      `)

      it('should return cloudflare image', async () => {
        prismaMock.cloudflareImage.findFirstOrThrow.mockResolvedValue({
          id: 'testId',
          uploaded: true,
          userId: 'testUserId',
          uploadUrl: 'testUrl',
          createdAt: new Date(),
          updatedAt: new Date(),
          aspectRatio: null,
          videoId: null,
          blurhash: 'testBlurhash',
          blurhashAttemptedAt: null,
          teamId: null,
          mcpUpload: null,
          isAi: null
        })
        const result = await authClient({
          document: GET_MY_CLOUDFLARE_IMAGE_QUERY
        })
        expect(result).toEqual({
          data: {
            getMyCloudflareImage: {
              id: 'testId',
              uploadUrl: 'testUrl',
              userId: 'testUserId',
              aspectRatio: null
            }
          }
        })
        expect(
          prismaMock.cloudflareImage.findFirstOrThrow
        ).toHaveBeenCalledWith({
          where: { id: 'testId', userId: 'testUserId' }
        })
      })
    })
  })

  describe('mutations', () => {
    describe('createCloudflareUploadByFile', () => {
      const CREATE_CLOUDFLARE_UPLOAD_BY_FILE_MUTATION = graphql(`
        mutation createCloudflareUploadByFile($input: ImageInput!) {
          createCloudflareUploadByFile(input: $input) {
            id
            uploadUrl
            userId
            aspectRatio
          }
        }
      `)

      it('should return cloudflare image', async () => {
        mockCreateImageByDirectUpload.mockResolvedValue({
          id: 'id',
          uploadURL: 'testUrl'
        })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          uploaded: true,
          userId: 'testUserId',
          uploadUrl: 'testUrl',
          createdAt: new Date(),
          updatedAt: new Date(),
          aspectRatio: ImageAspectRatio.hd,
          videoId: 'videoId',
          blurhash: null,
          blurhashAttemptedAt: null,
          teamId: null,
          mcpUpload: null,
          isAi: null
        })
        const result = await authClient({
          document: CREATE_CLOUDFLARE_UPLOAD_BY_FILE_MUTATION,
          variables: {
            input: {
              aspectRatio: ImageAspectRatio.hd,
              videoId: 'videoId'
            }
          }
        })
        expect(result).toEqual({
          data: {
            createCloudflareUploadByFile: {
              id: 'id',
              uploadUrl: 'testUrl',
              userId: 'testUserId',
              aspectRatio: ImageAspectRatio.hd
            }
          }
        })
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            userId: 'testUserId',
            uploadUrl: 'testUrl',
            aspectRatio: ImageAspectRatio.hd,
            videoId: 'videoId',
            isAi: false,
            teamId: null
          }
        })
        expect(mockCreateImageByDirectUpload).toHaveBeenCalledWith()
      })

      const CREATE_BY_FILE_WITH_JOURNEY_MUTATION = graphql(`
        mutation createCloudflareUploadByFileWithJourney($journeyId: ID) {
          createCloudflareUploadByFile(journeyId: $journeyId) {
            id
          }
        }
      `)

      it('should persist teamId from the journey when journeyId is provided', async () => {
        mockCreateImageByDirectUpload.mockResolvedValue({
          id: 'id',
          uploadURL: 'testUrl'
        })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [{ id: 'userTeamId' }] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        await authClient({
          document: CREATE_BY_FILE_WITH_JOURNEY_MUTATION,
          variables: { journeyId: 'journeyId' }
        })

        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: 'teamId' })
          })
        )
      })

      it('should create the asset without a teamId when caller lacks access to the journey team', async () => {
        mockCreateImageByDirectUpload.mockResolvedValue({
          id: 'id',
          uploadURL: 'testUrl'
        })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_BY_FILE_WITH_JOURNEY_MUTATION,
          variables: { journeyId: 'journeyId' }
        })) as {
          data: unknown
          errors?: { extensions?: { code?: string } }[]
        }

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: null })
          })
        )
      })

      describe('with teamId', () => {
        const CREATE_BY_FILE_WITH_TEAM_MUTATION = graphql(`
          mutation createCloudflareUploadByFileWithTeam($teamId: ID) {
            createCloudflareUploadByFile(teamId: $teamId) {
              id
            }
          }
        `)

        it('stores the team on the image', async () => {
          mockCreateImageByDirectUpload.mockResolvedValue({
            id: 'id',
            uploadURL: 'testUrl'
          })
          journeysPrismaMock.userTeam.findUnique.mockResolvedValue({
            id: 'userTeamId'
          } as never)
          prismaMock.cloudflareImage.create.mockResolvedValue({
            id: 'id'
          } as unknown as CloudflareImage)

          const result = (await authClient({
            document: CREATE_BY_FILE_WITH_TEAM_MUTATION,
            variables: { teamId: 'teamId' }
          })) as { errors?: unknown }

          expect(result.errors).toBeUndefined()
          expect(journeysPrismaMock.userTeam.findUnique).toHaveBeenCalledWith({
            where: { teamId_userId: { teamId: 'teamId', userId: 'testUserId' } }
          })
          expect(journeysPrismaMock.journey.findUnique).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                teamId: 'teamId',
                userId: 'testUserId'
              })
            })
          )
        })

        it('refuses a non-member', async () => {
          journeysPrismaMock.userTeam.findUnique.mockResolvedValue(null)

          const result = (await authClient({
            document: CREATE_BY_FILE_WITH_TEAM_MUTATION,
            variables: { teamId: 'teamId' }
          })) as { errors?: { extensions?: { code?: string } }[] }

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageByDirectUpload).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
        })
      })
    })

    describe('createCloudflareUploadByUrl', () => {
      const CREATE_CLOUDFLARE_UPLOAD_BY_URL_MUTATION = graphql(`
        mutation createCloudflareUploadByUrl(
          $url: String!
          $input: ImageInput!
        ) {
          createCloudflareUploadByUrl(url: $url, input: $input) {
            id
            uploadUrl
            userId
            aspectRatio
            blurhash
          }
        }
      `)

      it('should return cloudflare image and queue blurhash job', async () => {
        mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          uploaded: true,
          userId: 'testUserId',
          uploadUrl: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          aspectRatio: ImageAspectRatio.banner,
          videoId: 'videoId',
          blurhash: null,
          blurhashAttemptedAt: null,
          teamId: null,
          mcpUpload: null,
          isAi: null
        })
        const result = await authClient({
          document: CREATE_CLOUDFLARE_UPLOAD_BY_URL_MUTATION,
          variables: {
            url: 'testUrl',
            input: {
              aspectRatio: ImageAspectRatio.banner,
              videoId: 'videoId'
            }
          }
        })
        expect(result).toEqual({
          data: {
            createCloudflareUploadByUrl: {
              id: 'id',
              uploadUrl: null,
              userId: 'testUserId',
              aspectRatio: ImageAspectRatio.banner,
              blurhash: null
            }
          }
        })
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            uploaded: true,
            userId: 'testUserId',
            aspectRatio: ImageAspectRatio.banner,
            videoId: 'videoId',
            isAi: false,
            teamId: null
          }
        })
        expect(mockCreateImageFromUrl).toHaveBeenCalledWith('testUrl')
        expect(mockedQueue.add).toHaveBeenCalledWith(
          'api-media-process-image-blurhash-job',
          { imageId: 'id' }
        )
      })

      const CREATE_BY_URL_WITH_JOURNEY_MUTATION = graphql(`
        mutation createCloudflareUploadByUrlWithJourney(
          $url: String!
          $journeyId: ID
        ) {
          createCloudflareUploadByUrl(url: $url, journeyId: $journeyId) {
            id
          }
        }
      `)

      it('should persist teamId from the journey when journeyId is provided', async () => {
        mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [{ id: 'userTeamId' }] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        await authClient({
          document: CREATE_BY_URL_WITH_JOURNEY_MUTATION,
          variables: { url: 'testUrl', journeyId: 'journeyId' }
        })

        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: 'teamId' })
          })
        )
      })

      it('should create the asset without a teamId when caller lacks access to the journey team', async () => {
        mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_BY_URL_WITH_JOURNEY_MUTATION,
          variables: { url: 'testUrl', journeyId: 'journeyId' }
        })) as {
          data: unknown
          errors?: { extensions?: { code?: string } }[]
        }

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: null })
          })
        )
      })

      describe('with teamId', () => {
        const CREATE_BY_URL_WITH_TEAM_MUTATION = graphql(`
          mutation createCloudflareUploadByUrlWithTeam(
            $url: String!
            $teamId: ID
          ) {
            createCloudflareUploadByUrl(url: $url, teamId: $teamId) {
              id
            }
          }
        `)

        it('stores the team on the image', async () => {
          mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
          journeysPrismaMock.userTeam.findUnique.mockResolvedValue({
            id: 'userTeamId'
          } as never)
          prismaMock.cloudflareImage.create.mockResolvedValue({
            id: 'id'
          } as unknown as CloudflareImage)

          const result = (await authClient({
            document: CREATE_BY_URL_WITH_TEAM_MUTATION,
            variables: {
              url: 'https://example.com/picture.jpg',
              teamId: 'teamId'
            }
          })) as { errors?: unknown }

          expect(result.errors).toBeUndefined()
          expect(journeysPrismaMock.userTeam.findUnique).toHaveBeenCalledWith({
            where: { teamId_userId: { teamId: 'teamId', userId: 'testUserId' } }
          })
          expect(mockCreateImageFromUrl).toHaveBeenCalledWith(
            'https://example.com/picture.jpg'
          )
          expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                teamId: 'teamId',
                userId: 'testUserId'
              })
            })
          )
        })

        it('refuses a non-member', async () => {
          journeysPrismaMock.userTeam.findUnique.mockResolvedValue(null)

          const result = (await authClient({
            document: CREATE_BY_URL_WITH_TEAM_MUTATION,
            variables: {
              url: 'https://example.com/picture.jpg',
              teamId: 'teamId'
            }
          })) as { errors?: { extensions?: { code?: string } }[] }

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageFromUrl).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
        })
      })
    })

    describe('createCloudflareImageFromPrompt', () => {
      const CREATE_CLOUDFLARE_IMAGE_FROM_PROMPT_MUTATION = graphql(`
        mutation createCloudflareImageFromPrompt(
          $prompt: String!
          $input: ImageInput!
        ) {
          createCloudflareImageFromPrompt(prompt: $prompt, input: $input) {
            id
            uploadUrl
            userId
            aspectRatio
            blurhash
          }
        }
      `)

      it('should return cloudflare image and queue blurhash job', async () => {
        mockCreateImageFromText.mockResolvedValue({ id: 'id' })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          uploaded: true,
          userId: 'testUserId',
          uploadUrl: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          aspectRatio: ImageAspectRatio.hd,
          videoId: 'videoId',
          blurhash: null,
          blurhashAttemptedAt: null,
          teamId: null,
          mcpUpload: null,
          isAi: null
        })
        const result = await authClient({
          document: CREATE_CLOUDFLARE_IMAGE_FROM_PROMPT_MUTATION,
          variables: {
            prompt: 'test prompt',
            input: {
              aspectRatio: ImageAspectRatio.hd,
              videoId: 'videoId'
            }
          }
        })
        expect(result).toEqual({
          data: {
            createCloudflareImageFromPrompt: {
              id: 'id',
              uploadUrl: null,
              userId: 'testUserId',
              aspectRatio: ImageAspectRatio.hd,
              blurhash: null
            }
          }
        })
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            uploaded: true,
            userId: 'testUserId',
            aspectRatio: ImageAspectRatio.hd,
            videoId: 'videoId',
            isAi: true,
            teamId: null
          }
        })
        expect(mockCreateImageFromText).toHaveBeenCalledWith('test prompt')
        expect(mockedQueue.add).toHaveBeenCalledWith(
          'api-media-process-image-blurhash-job',
          { imageId: 'id' }
        )
      })

      it('does not create a library record or queue work when generation fails', async () => {
        mockCreateImageFromText.mockRejectedValueOnce(
          new Error('Generation handoff unresolved')
        )
        const result = await authClient({
          document: CREATE_CLOUDFLARE_IMAGE_FROM_PROMPT_MUTATION,
          variables: {
            prompt: 'test prompt',
            input: { aspectRatio: ImageAspectRatio.hd }
          }
        })
        expect(result).toHaveProperty('errors')
        expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
        expect(mockedQueue.add).not.toHaveBeenCalled()
      })

      const CREATE_FROM_PROMPT_WITH_JOURNEY_MUTATION = graphql(`
        mutation createCloudflareImageFromPromptWithJourney(
          $prompt: String!
          $journeyId: ID
        ) {
          createCloudflareImageFromPrompt(
            prompt: $prompt
            journeyId: $journeyId
          ) {
            id
          }
        }
      `)

      it('should persist teamId from the journey when journeyId is provided', async () => {
        mockCreateImageFromText.mockResolvedValue({ id: 'id' })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [{ id: 'userTeamId' }] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        await authClient({
          document: CREATE_FROM_PROMPT_WITH_JOURNEY_MUTATION,
          variables: { prompt: 'test prompt', journeyId: 'journeyId' }
        })

        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: 'teamId' })
          })
        )
      })

      it('should create the asset without a teamId when caller lacks access to the journey team', async () => {
        mockCreateImageFromText.mockResolvedValue({ id: 'id' })
        journeysPrismaMock.journey.findUnique.mockResolvedValue({
          teamId: 'teamId',
          team: { userTeams: [] }
        } as never)
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_FROM_PROMPT_WITH_JOURNEY_MUTATION,
          variables: { prompt: 'test prompt', journeyId: 'journeyId' }
        })) as {
          data: unknown
          errors?: { extensions?: { code?: string } }[]
        }

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ teamId: null })
          })
        )
      })
    })

    describe('deleteCloudflareImage', () => {
      const DELETE_CLOUDFLARE_IMAGE_MUTATION = graphql(`
        mutation deleteCloudflareImage {
          deleteCloudflareImage(id: "testId")
        }
      `)

      it('should return true if publisher', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'testUserId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
          userId: 'notUser'
        } as unknown as CloudflareImage)
        const result = await authClient({
          document: DELETE_CLOUDFLARE_IMAGE_MUTATION
        })
        expect(
          prismaMock.cloudflareImage.findUniqueOrThrow
        ).toHaveBeenCalledWith({
          where: { id: 'testId' }
        })
        expect(mockDeleteImage).not.toHaveBeenCalled()
        expect(result).toEqual({
          data: {
            deleteCloudflareImage: true
          }
        })
        expect(prismaMock.cloudflareImage.delete).toHaveBeenCalledWith({
          where: { id: 'testId' }
        })
      })

      it('should return true if not publisher', async () => {
        prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
          userId: 'testUserId'
        } as unknown as CloudflareImage)
        const result = await authClient({
          document: DELETE_CLOUDFLARE_IMAGE_MUTATION
        })
        expect(mockDeleteImage).toHaveBeenCalledWith('testId')
        expect(result).toEqual({
          data: {
            deleteCloudflareImage: true
          }
        })
        expect(
          prismaMock.cloudflareImage.findUniqueOrThrow
        ).toHaveBeenCalledWith({
          where: {
            id: 'testId',
            userId: 'testUserId'
          }
        })
        expect(prismaMock.cloudflareImage.delete).toHaveBeenCalledWith({
          where: { id: 'testId' }
        })
      })
    })

    describe('cloudflareUploadComplete', () => {
      const CLOUDFLARE_UPLOAD_COMPLETE_MUTATION = graphql(`
        mutation cloudflareUploadComplete {
          cloudflareUploadComplete(id: "testId")
        }
      `)

      it('should return true and queue blurhash job', async () => {
        const result = await authClient({
          document: CLOUDFLARE_UPLOAD_COMPLETE_MUTATION
        })
        expect(result).toEqual({
          data: {
            cloudflareUploadComplete: true
          }
        })
        expect(prismaMock.cloudflareImage.update).toHaveBeenCalledWith({
          where: { id: 'testId', userId: 'testUserId' },
          data: { uploaded: true }
        })
        expect(mockedQueue.add).toHaveBeenCalledWith(
          'api-media-process-image-blurhash-job',
          { imageId: 'testId' }
        )
      })
    })
  })
})

describe('MCP ordinary image resolvers with controlled authorization', () => {
  const id = 'mcp-d88b28b3-4464-4a6a-a2fc-e6ecbe34a61c'
  function fixture() {
    mockMediaAllocations(prismaMock)
    const mcpUpload: McpUploadContext = {
      userId: 'alice',
      connectionId: 'connection',
      journeyId: 'journey',
      teamId: 'team',
      grantVersion: 1,
      input: readRequest.parse({
        tool: 'journey_media_start',
        input: {
          journeyId: 'journey',
          kind: 'image_upload',
          idempotencyKey: 'file',
          file: {
            name: 'one.png',
            mime: 'image/png',
            size: 100,
            sha256: 'a'.repeat(64)
          }
        }
      }),
      stage: 'read',
      check: vi.fn(() => Promise.resolve()),
      allocate: (operation) => operation()
    }
    const context = {
      ...initContextCache(),
      type: 'authenticated' as const,
      user: { id: 'alice', firstName: '', emailVerified: true },
      currentRoles: [],
      mcpUpload
    }
    const request = (source: string) =>
      executeGraphQL({ schema, source, contextValue: context })
    return { request, mcpUpload }
  }

  beforeEach(() => vi.clearAllMocks())

  it('returns the allocated upload through the ordinary image mutation', async () => {
    const f = fixture()
    prismaMock.cloudflareImage.findUnique.mockResolvedValue(null)
    prismaMock.cloudflareImage.create.mockImplementation(({ data }) => {
      const record = { uploadUrl: null, ...data }
      prismaMock.cloudflareImage.findUnique.mockResolvedValue(record as never)
      return Promise.resolve(record) as never
    })
    prismaMock.mcpMediaExecution.updateMany.mockResolvedValue({ count: 1 })
    journeysPrismaMock.journey.findUnique.mockResolvedValue({
      teamId: 'team',
      team: { userTeams: [{ id: 'membership' }] }
    } as never)
    mockCreateImageByDirectUpload.mockResolvedValue({
      id,
      uploadURL: 'https://upload.imagedelivery.net/capability'
    })
    prismaMock.cloudflareImage.update.mockResolvedValue({
      id,
      uploadUrl: 'https://upload.imagedelivery.net/capability'
    } as never)
    expect(
      await f.request(
        'mutation { createCloudflareUploadByFile(journeyId:"journey") { id uploadUrl } }'
      )
    ).toMatchObject({
      data: {
        createCloudflareUploadByFile: {
          id,
          uploadUrl: 'https://upload.imagedelivery.net/capability'
        }
      }
    })
    expect(mockCreateImageByDirectUpload).toHaveBeenCalledWith(id)
  })

  it('keeps a rejected draft pending until its 415 report, then repeats the sanitized failure', async () => {
    const f = fixture()
    const image = {
      id,
      userId: 'alice',
      teamId: 'team',
      uploaded: false,
      mcpUpload: {
        connectionId: 'connection',
        journeyId: 'journey',
        payloadHash: 'original-hash'
      }
    }
    prismaMock.cloudflareImage.findUniqueOrThrow.mockImplementation(
      () => Promise.resolve(image) as never
    )
    prismaMock.cloudflareImage.updateMany.mockImplementation(({ data }) => {
      Object.assign(image, data)
      return Promise.resolve({ count: 1 }) as never
    })
    vi.mocked(cloudflareUploadProvider).mockReturnValue({
      status: vi.fn().mockResolvedValue('processing')
    } as never)
    const poll = () =>
      f.request(`mutation { cloudflareUploadComplete(id:"${id}") }`)
    expect(await poll()).toMatchObject({
      data: { cloudflareUploadComplete: false }
    })
    f.mcpUpload.input = readRequest.parse({
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
    })
    const report = () =>
      f.request(
        `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:415) }`
      )
    for (const response of [await report(), await poll(), await report()]) {
      expect(response.errors?.[0]).toMatchObject({
        message: 'Cloudflare rejected the file as an unsupported image (415).',
        extensions: {
          code: 'MEDIA_UPLOAD_FAILED',
          reason: 'UNSUPPORTED_IMAGE',
          httpStatus: 415
        }
      })
    }
    expect(image.mcpUpload).toEqual({
      connectionId: 'connection',
      journeyId: 'journey',
      payloadHash: 'original-hash',
      failure: {
        source: 'client_reported',
        reason: 'UNSUPPORTED_IMAGE',
        httpStatus: 415
      }
    })
    expect(prismaMock.cloudflareImage.updateMany).toHaveBeenCalledTimes(1)
    expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it.each([
    'already ready',
    'provider completes during report',
    'completion write races report'
  ])('keeps provider readiness authoritative when %s', async (scenario) => {
    const f = fixture()
    f.mcpUpload.input = readRequest.parse({
      tool: 'journey_media_report_failure',
      input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
    })
    const image = {
      id,
      userId: 'alice',
      teamId: 'team',
      uploaded: false,
      mcpUpload: {
        connectionId: 'connection',
        journeyId: 'journey',
        payloadHash: 'original-hash'
      }
    }
    prismaMock.cloudflareImage.findUniqueOrThrow.mockImplementation(
      () => Promise.resolve(image) as never
    )
    const observe = vi.fn().mockResolvedValue('ready')
    if (scenario !== 'already ready')
      observe.mockResolvedValueOnce('processing')
    vi.mocked(cloudflareUploadProvider).mockReturnValue({
      status: observe
    } as never)
    prismaMock.cloudflareImage.updateMany.mockImplementation(
      ({ where, data }) => {
        expect(where).toMatchObject({
          uploaded: false,
          mcpUpload: { equals: image.mcpUpload }
        })
        if (scenario === 'completion write races report') {
          image.uploaded = true
          return Promise.resolve({ count: 0 }) as never
        }
        Object.assign(image, data)
        return Promise.resolve({ count: 1 }) as never
      }
    )
    const response = await f.request(
      `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:415) }`
    )
    expect(response).toMatchObject({
      data: { reportCloudflareUploadFailure: true }
    })
    expect(response.errors).toBeUndefined()
    expect(prismaMock.cloudflareImage.updateMany).toHaveBeenCalledTimes(
      scenario === 'already ready' ? 0 : 1
    )
    if (scenario === 'completion write races report')
      expect(image.mcpUpload).not.toHaveProperty('failure')
  })

  it.each(
    ['poll', 'report'].flatMap((operation) =>
      ['draft', 'missing', 'inconclusive', 'ready'].map((status) => ({
        operation,
        status
      }))
    )
  )(
    'requires provider readiness despite a local uploaded flag for $operation with $status details',
    async ({ operation, status }) => {
      const f = fixture()
      f.mcpUpload.input = readRequest.parse({
        tool: 'journey_media_report_failure',
        input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
      })
      prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
        id,
        userId: 'alice',
        teamId: 'team',
        uploaded: true,
        mcpUpload: {
          connectionId: 'connection',
          journeyId: 'journey',
          payloadHash: 'original-hash'
        }
      } as never)
      const { cloudflareUploadProvider: actualProvider } =
        await vi.importActual<typeof import('../../../lib/mcpImageProvider')>(
          '../../../lib/mcpImageProvider'
        )
      vi.mocked(cloudflareUploadProvider).mockReturnValue(
        actualProvider({
          CLOUDFLARE_ACCOUNT_ID: 'controlled-account',
          CLOUDFLARE_IMAGES_TOKEN: 'controlled-token'
        })
      )
      vi.stubGlobal('fetch', async () =>
        status === 'missing'
          ? new Response(null, { status: 404 })
          : Response.json({
              success: true,
              result: {
                id,
                ...(status === 'draft' ? { draft: true } : {}),
                ...(status === 'ready'
                  ? { uploaded: '2026-12-21T00:00:00Z' }
                  : {})
              }
            })
      )
      try {
        const field =
          operation === 'report'
            ? 'reportCloudflareUploadFailure'
            : 'cloudflareUploadComplete'
        const response = await f.request(
          `mutation { ${field}(id:"${id}"${operation === 'report' ? ', httpStatus:415' : ''}) }`
        )
        if (
          status === 'ready' ||
          (operation === 'poll' && status === 'draft')
        ) {
          expect(response.errors).toBeUndefined()
          expect(response.data?.[field]).toBe(status === 'ready')
        } else {
          expect(response.errors?.[0].extensions.code).toBe(
            'DEPENDENCY_UNAVAILABLE'
          )
        }
        expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
        expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
        expect(queue.add).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it.each(['processing', 'unknown'] as const)(
    'rechecks provider status after a racing local completion with %s details',
    async (status) => {
      const f = fixture()
      f.mcpUpload.input = readRequest.parse({
        tool: 'journey_media_report_failure',
        input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
      })
      const image = {
        id,
        userId: 'alice',
        teamId: 'team',
        uploaded: false,
        mcpUpload: {
          connectionId: 'connection',
          journeyId: 'journey',
          payloadHash: 'original-hash'
        }
      }
      prismaMock.cloudflareImage.findUniqueOrThrow.mockImplementation(
        () => Promise.resolve(image) as never
      )
      prismaMock.cloudflareImage.updateMany.mockImplementation(({ where }) => {
        expect(where).toMatchObject({ uploaded: false })
        image.uploaded = true
        return Promise.resolve({ count: 0 }) as never
      })
      const observe = vi
        .fn()
        .mockResolvedValueOnce('processing')
        .mockResolvedValue(status)
      vi.mocked(cloudflareUploadProvider).mockReturnValue({
        status: observe
      } as never)
      const response = await f.request(
        `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:415) }`
      )
      expect(response.errors?.[0].extensions.code).toBe(
        'DEPENDENCY_UNAVAILABLE'
      )
      expect(observe).toHaveBeenCalledTimes(2)
      expect(image.mcpUpload).not.toHaveProperty('failure')
      expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
      expect(queue.add).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'keeps inconclusive image details retryable for reporting and polling, reported=%s',
    async (reported) => {
      const f = fixture()
      f.mcpUpload.input = readRequest.parse({
        tool: 'journey_media_report_failure',
        input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
      })
      const metadata = {
        connectionId: 'connection',
        journeyId: 'journey',
        payloadHash: 'original-hash',
        ...(reported
          ? {
              failure: {
                source: 'client_reported',
                reason: 'UNSUPPORTED_IMAGE',
                httpStatus: 415
              }
            }
          : {})
      }
      const image = {
        id,
        userId: 'alice',
        teamId: 'team',
        uploaded: false,
        mcpUpload: metadata
      }
      prismaMock.cloudflareImage.findUniqueOrThrow.mockImplementation(
        () => Promise.resolve(image) as never
      )
      prismaMock.cloudflareImage.updateMany.mockImplementation(({ data }) => {
        Object.assign(image, data)
        return Promise.resolve({ count: 1 }) as never
      })
      const { cloudflareUploadProvider: actualProvider } =
        await vi.importActual<typeof import('../../../lib/mcpImageProvider')>(
          '../../../lib/mcpImageProvider'
        )
      vi.mocked(cloudflareUploadProvider).mockReturnValue(
        actualProvider({
          CLOUDFLARE_ACCOUNT_ID: 'controlled-account',
          CLOUDFLARE_IMAGES_TOKEN: 'controlled-token'
        })
      )
      vi.stubGlobal('fetch', async () =>
        Response.json({ success: true, result: { id } })
      )
      try {
        const report = () =>
          f.request(
            `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:415) }`
          )
        const poll = () =>
          f.request(`mutation { cloudflareUploadComplete(id:"${id}") }`)
        for (const response of [await report(), await poll(), await report()])
          expect(response.errors?.[0].extensions.code).toBe(
            'DEPENDENCY_UNAVAILABLE'
          )
        expect(image.mcpUpload).toEqual(metadata)
        expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
        expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
        expect(queue.add).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it.each(['unknown', 'timeout', 'unsupported response'])(
    'does not record a failure when provider status is %s',
    async (scenario) => {
      const f = fixture()
      f.mcpUpload.input = readRequest.parse({
        tool: 'journey_media_report_failure',
        input: { journeyId: 'journey', jobId: id, httpStatus: 415 }
      })
      prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
        userId: 'alice',
        teamId: 'team',
        uploaded: false,
        mcpUpload: {
          connectionId: 'connection',
          journeyId: 'journey',
          payloadHash: 'hash'
        }
      } as never)
      vi.mocked(cloudflareUploadProvider).mockReturnValue({
        status:
          scenario === 'unknown'
            ? vi.fn().mockResolvedValue('unknown')
            : vi
                .fn()
                .mockRejectedValue(new Error('controlled provider unavailable'))
      } as never)
      const response = await f.request(
        `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:415) }`
      )
      expect(response.errors).toHaveLength(1)
      expect(response.errors?.[0].extensions.code).not.toBe(
        'MEDIA_UPLOAD_FAILED'
      )
      expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
      expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
    }
  )

  it('rejects unsupported report statuses and ordinary Admin reporting without changing ordinary completion', async () => {
    const f = fixture()
    for (const status of [400, 408, 500]) {
      const response = await f.request(
        `mutation { reportCloudflareUploadFailure(id:"${id}", httpStatus:${status}) }`
      )
      expect(response.errors).toHaveLength(1)
    }
    const response = await executeGraphQL({
      schema,
      source:
        'mutation { reportCloudflareUploadFailure(id:"testId", httpStatus:415) }',
      contextValue: {
        ...initContextCache(),
        type: 'authenticated',
        user: { id: 'alice', emailVerified: true },
        currentRoles: []
      }
    })
    expect(response.errors).toHaveLength(1)
    expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
    expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'keeps unknown provider status retryable during polling, reported=%s',
    async (reported) => {
      const f = fixture()
      prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
        uploaded: false,
        teamId: 'team',
        mcpUpload: {
          connectionId: 'connection',
          journeyId: 'journey',
          ...(reported
            ? {
                failure: {
                  source: 'client_reported',
                  reason: 'UNSUPPORTED_IMAGE',
                  httpStatus: 415
                }
              }
            : {})
        }
      } as never)
      vi.mocked(cloudflareUploadProvider).mockReturnValue({
        status: vi.fn().mockResolvedValue('unknown')
      } as never)
      const response = await f.request(
        `mutation { cloudflareUploadComplete(id:"${id}") }`
      )
      expect(response.errors?.[0].extensions.code).toBe(
        'DEPENDENCY_UNAVAILABLE'
      )
      expect(prismaMock.cloudflareImage.updateMany).not.toHaveBeenCalled()
      expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
    }
  )

  it.each(['processing', 'ready', 'unknown'] as const)(
    'checks provider completion before releasing an image with %s status',
    async (status) => {
      const f = fixture()
      const observe = vi.fn(() => Promise.resolve(status))
      vi.mocked(cloudflareUploadProvider).mockReturnValue({
        status: observe
      } as never)
      prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
        uploaded: false,
        teamId: 'team',
        mcpUpload: { connectionId: 'connection', journeyId: 'journey' }
      } as never)
      const response = await f.request(
        `mutation { cloudflareUploadComplete(id:"${id}") }`
      )
      if (status === 'unknown')
        expect(response.errors?.[0].extensions.code).toBe(
          'DEPENDENCY_UNAVAILABLE'
        )
      else
        expect(response.data?.cloudflareUploadComplete).toBe(status === 'ready')
      expect(prismaMock.cloudflareImage.update).toHaveBeenCalledTimes(
        status === 'ready' ? 1 : 0
      )
    }
  )
})

vi.mock('../../../lib/mcpImageProvider', () => ({
  cloudflareUploadProvider: vi.fn()
}))

const { graphql: executeGraphQL } = createRequire(import.meta.url)(
  'graphql'
) as typeof import('graphql')
