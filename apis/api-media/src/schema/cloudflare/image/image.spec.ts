import { type Mocked, type MockedFunction, vi } from 'vitest'

import {
  CloudflareImage,
  ImageAspectRatio,
  MediaRole
} from '@core/prisma/media/client'
import { graphql } from '@core/shared/gql'

import { getClient } from '../../../../test/client'
import { journeysPrismaMock } from '../../../../test/journeysPrismaMock'
import { prismaMock } from '../../../../test/prismaMock'
import { queue } from '../../../workers/processImageBlurhash/queue'

import {
  createImageByDirectUpload,
  createImageFromText,
  createImageFromUrl,
  deleteImage
} from './service'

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

interface MutationResult {
  data?: unknown
  errors?: { message: string; extensions?: { code?: string } }[]
}

function mockCallerRoles(roles: MediaRole[]): void {
  prismaMock.userMediaRole.findUnique.mockResolvedValue({
    id: 'userMediaRoleId',
    userId: 'testUserId',
    roles,
    createdAt: new Date(),
    updatedAt: new Date()
  })
}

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

      it('should return cloudflare image when a publisher links a video', async () => {
        mockCallerRoles(['publisher'])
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

      it.each<{ roles: MediaRole[] }>([
        { roles: [] },
        { roles: ['youtubeAdmin', 'shortLinkAdmin'] }
      ])(
        'should refuse a videoId when the caller has roles $roles',
        async ({ roles }) => {
          mockCallerRoles(roles)

          const result = (await authClient({
            document: CREATE_CLOUDFLARE_UPLOAD_BY_FILE_MUTATION,
            variables: {
              input: { aspectRatio: ImageAspectRatio.hd, videoId: 'videoId' }
            }
          })) as MutationResult

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageByDirectUpload).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
          expect(mockedQueue.add).not.toHaveBeenCalled()
        }
      )

      it('should create an image without a videoId for a caller with no roles', async () => {
        mockCreateImageByDirectUpload.mockResolvedValue({
          id: 'id',
          uploadURL: 'testUrl'
        })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          userId: 'testUserId'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_CLOUDFLARE_UPLOAD_BY_FILE_MUTATION,
          variables: {
            input: { aspectRatio: ImageAspectRatio.hd }
          }
        })) as MutationResult

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: 'testUserId',
              videoId: undefined
            })
          })
        )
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

      it('should return cloudflare image and queue blurhash job when a publisher links a video', async () => {
        mockCallerRoles(['publisher'])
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

      it.each<{ roles: MediaRole[] }>([
        { roles: [] },
        { roles: ['youtubeAdmin', 'shortLinkAdmin'] }
      ])(
        'should refuse a videoId when the caller has roles $roles',
        async ({ roles }) => {
          mockCallerRoles(roles)

          const result = (await authClient({
            document: CREATE_CLOUDFLARE_UPLOAD_BY_URL_MUTATION,
            variables: {
              url: 'testUrl',
              input: { aspectRatio: ImageAspectRatio.hd, videoId: 'videoId' }
            }
          })) as MutationResult

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageFromUrl).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
          expect(mockedQueue.add).not.toHaveBeenCalled()
        }
      )

      it('should create an image without a videoId for a caller with no roles', async () => {
        mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          userId: 'testUserId'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_CLOUDFLARE_UPLOAD_BY_URL_MUTATION,
          variables: {
            url: 'testUrl',
            input: { aspectRatio: ImageAspectRatio.hd }
          }
        })) as MutationResult

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: 'testUserId',
              videoId: undefined
            })
          })
        )
      })

      describe('as an interop caller', () => {
        const CREATE_BY_URL_AS_INTEROP_MUTATION = graphql(`
          mutation createCloudflareUploadByUrlAsInterop(
            $url: String!
            $input: ImageInput
          ) {
            createCloudflareUploadByUrl(url: $url, input: $input) {
              id
            }
          }
        `)

        const interopClient = getClient({
          headers: {
            'interop-token': 'test-token',
            'x-forwarded-for': '1.1.1.1'
          }
        })

        beforeEach(() => {
          vi.stubEnv('INTEROP_TOKEN', 'test-token')
          vi.stubEnv('NAT_ADDRESSES', '1.1.1.1')
        })

        afterEach(() => {
          vi.unstubAllEnvs()
        })

        it('should refuse a videoId', async () => {
          const result = (await interopClient({
            document: CREATE_BY_URL_AS_INTEROP_MUTATION,
            variables: {
              url: 'testUrl',
              input: { aspectRatio: ImageAspectRatio.hd, videoId: 'videoId' }
            }
          })) as MutationResult

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageFromUrl).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
          expect(mockedQueue.add).not.toHaveBeenCalled()
        })

        it('should create an image without a videoId', async () => {
          mockCreateImageFromUrl.mockResolvedValue({ id: 'id' })
          prismaMock.cloudflareImage.create.mockResolvedValue({
            id: 'id'
          } as unknown as CloudflareImage)

          const result = (await interopClient({
            document: CREATE_BY_URL_AS_INTEROP_MUTATION,
            variables: {
              url: 'testUrl',
              input: { aspectRatio: ImageAspectRatio.hd }
            }
          })) as MutationResult

          expect(result.errors).toBeUndefined()
          expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                userId: 'system-ai',
                videoId: undefined
              })
            })
          )
        })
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

      it('should return cloudflare image and queue blurhash job when a publisher links a video', async () => {
        mockCallerRoles(['publisher'])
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
        expect(mockedQueue.add).toHaveBeenCalledWith(
          'api-media-process-image-blurhash-job',
          { imageId: 'id' }
        )
      })

      it.each<{ roles: MediaRole[] }>([
        { roles: [] },
        { roles: ['youtubeAdmin', 'shortLinkAdmin'] }
      ])(
        'should refuse a videoId when the caller has roles $roles',
        async ({ roles }) => {
          mockCallerRoles(roles)

          const result = (await authClient({
            document: CREATE_CLOUDFLARE_IMAGE_FROM_PROMPT_MUTATION,
            variables: {
              prompt: 'test prompt',
              input: { aspectRatio: ImageAspectRatio.hd, videoId: 'videoId' }
            }
          })) as MutationResult

          expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
          expect(mockCreateImageFromText).not.toHaveBeenCalled()
          expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
          expect(mockedQueue.add).not.toHaveBeenCalled()
        }
      )

      it('should create an image without a videoId for a caller with no roles', async () => {
        mockCreateImageFromText.mockResolvedValue({ id: 'id' })
        prismaMock.cloudflareImage.create.mockResolvedValue({
          id: 'id',
          userId: 'testUserId'
        } as unknown as CloudflareImage)

        const result = (await authClient({
          document: CREATE_CLOUDFLARE_IMAGE_FROM_PROMPT_MUTATION,
          variables: {
            prompt: 'test prompt',
            input: { aspectRatio: ImageAspectRatio.hd }
          }
        })) as MutationResult

        expect(result.errors).toBeUndefined()
        expect(prismaMock.cloudflareImage.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              userId: 'testUserId',
              videoId: undefined
            })
          })
        )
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
