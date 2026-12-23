import { type MockedFunction, beforeEach, vi } from 'vitest'

import {
  BibleCitation,
  CloudflareImage,
  CloudflareR2,
  ImageAspectRatio,
  Keyword,
  Prisma,
  Video,
  VideoDescription,
  VideoEdition,
  VideoImageAlt,
  VideoLabel,
  VideoSnippet,
  VideoStudyQuestion,
  VideoSubtitle,
  VideoTitle,
  VideoVariant
} from '@core/prisma/media/client'
import { ResultOf, graphql } from '@core/shared/gql'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { bumpVideoAndAncestorsUpdatedAt } from '../../lib/bumpVideoUpdatedAt'
import { videoCacheReset } from '../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../workers/videoAlgoliaSync'
import { requestVideoVariantReconciliation } from '../videoVariantReconciliation/requestVideoVariantReconciliation'

import {
  findContainerParentIds,
  updateParentCollectionLanguages,
  updateVideoAvailableLanguages
} from './lib/updateAvailableLanguages'
import { getLanguageIdFromInfo } from './video'

vi.mock('../../lib/bumpVideoUpdatedAt', () => ({
  bumpVideoAndAncestorsUpdatedAt: vi.fn().mockResolvedValue([])
}))

vi.mock('./lib/updateAvailableLanguages', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./lib/updateAvailableLanguages')>()
  return {
    ...actual,
    updateVideoAvailableLanguages: vi
      .fn()
      .mockResolvedValue({ before: [], after: [] }),
    updateParentCollectionLanguages: vi.fn(),
    findContainerParentIds: vi.fn().mockResolvedValue([])
  }
})

vi.mock('../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn(),
  videoOnlyScope: {
    syncVideoRecord: true,
    syncAllVariants: false,
    syncPublishedFlag: false,
    dirtyVariantIds: [],
    deletedVariantIds: []
  }
}))

vi.mock(
  '../videoVariantReconciliation/requestVideoVariantReconciliation',
  () => ({
    requestVideoVariantReconciliation: vi.fn()
  })
)

vi.mock('../../lib/videoCacheReset', () => ({
  videoCacheReset: vi.fn()
}))

const mockedFindContainerParentIds = vi.mocked(findContainerParentIds)
const mockedUpdateParentCollectionLanguages = vi.mocked(
  updateParentCollectionLanguages
)
const mockedEnqueueVideoAlgoliaSync = vi.mocked(enqueueVideoAlgoliaSync)
const mockedRequestVideoVariantReconciliation = vi.mocked(
  requestVideoVariantReconciliation
)
const mockedUpdateVideoAvailableLanguages = vi.mocked(
  updateVideoAvailableLanguages
)
const mockedVideoCacheReset = vi.mocked(videoCacheReset)

describe('video', () => {
  beforeEach(() => {
    vi.mocked(bumpVideoAndAncestorsUpdatedAt).mockClear()
  })

  const client = getClient()

  const authClient = getClient({
    headers: {
      authorization: 'token'
    },
    context: {
      currentRoles: ['publisher']
    }
  })

  type VideoAndIncludes = Video & {
    bibleCitation: BibleCitation[]
    keywords: Keyword[]
    title: VideoTitle[]
    snippet: VideoSnippet[]
    description: VideoDescription[]
    studyQuestions: VideoStudyQuestion[]
    imageAlt: VideoImageAlt[]
    children: Video[]
    parents: Video[]
    subtitles: VideoSubtitle[]
    images: CloudflareImage[]
    cloudflareAssets: CloudflareR2[]
    variants: VideoVariant[]
    videoEditions: VideoEdition[]
    availableLanguages: string[]
    originId: string | null
    _count: {
      children: number
      variants: number
    }
  }

  const children: Video[] = [
    {
      id: 'videoId2',
      label: 'collection',
      primaryLanguageId: 'primaryLanguageId',
      slug: null,
      noIndex: null,
      published: true,
      childIds: [],
      availableLanguages: [],
      locked: false,
      originId: null,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    },
    {
      id: 'videoId1',
      label: 'collection',
      primaryLanguageId: 'primaryLanguageId',
      slug: null,
      noIndex: null,
      published: true,
      childIds: [],
      availableLanguages: [],
      locked: false,
      originId: null,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    }
  ]

  const parents: Video[] = [
    {
      id: 'videoId3',
      label: 'collection',
      primaryLanguageId: 'primaryLanguageId',
      slug: null,
      noIndex: null,
      published: true,
      childIds: [],
      availableLanguages: [],
      locked: false,
      originId: null,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    },
    {
      id: 'videoId4',
      label: 'collection',
      primaryLanguageId: 'primaryLanguageId',
      slug: null,
      noIndex: null,
      published: true,
      childIds: [],
      availableLanguages: [],
      locked: false,
      originId: null,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    }
  ]

  const videos: VideoAndIncludes[] = [
    {
      id: 'videoId',
      label: 'behindTheScenes',
      primaryLanguageId: 'primaryLanguageId',
      slug: null,
      noIndex: null,
      published: true,
      childIds: ['videoId1', 'videoId2'],
      availableLanguages: [],
      originId: 'originId',
      locked: false,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      _count: {
        children: 1,
        variants: 2
      },
      bibleCitation: [
        {
          id: 'bibleCitationId',
          osisId: 'Gen',
          bibleBookId: 'bibleBookId',
          chapterStart: 1,
          chapterEnd: -1,
          verseStart: 1,
          verseEnd: -1,
          videoId: 'videoId',
          order: 0,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      keywords: [
        {
          id: 'keywordId',
          value: 'value',
          languageId: 'languageId',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      title: [
        {
          id: 'titleId',
          value: 'value',
          primary: true,
          languageId: 'languageId',
          videoId: 'videoId',
          crowdInId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      snippet: [
        {
          id: 'snippetId',
          value: 'value',
          primary: true,
          languageId: 'languageId',
          videoId: 'videoId',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      description: [
        {
          id: 'descriptionId',
          value: 'value',
          primary: true,
          languageId: 'languageId',
          videoId: 'videoId',
          crowdInId: null,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      studyQuestions: [
        {
          id: 'studyQuestionId',
          value: 'value',
          order: 0,
          languageId: 'languageId',
          videoId: 'videoId',
          primary: true,
          crowdInId: 'crowdInId',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      imageAlt: [
        {
          id: 'imageAltId',
          value: 'value',
          languageId: 'languageId',
          videoId: 'videoId',
          primary: true,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      children,
      parents,
      subtitles: [
        {
          id: 'subtitleId',
          languageId: 'languageId',
          edition: 'edition',
          vttSrc: null,
          srtSrc: null,
          videoId: 'videoId',
          primary: true,
          vttAssetId: null,
          vttVersion: 1,
          srtAssetId: null,
          srtVersion: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: 'subtitleId1',
          languageId: 'languageId',
          edition: 'edition',
          vttSrc: 'vttSrc',
          srtSrc: null,
          videoId: 'videoId',
          primary: true,
          vttAssetId: null,
          vttVersion: 1,
          srtAssetId: null,
          srtVersion: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: 'subtitleId2',
          languageId: 'languageId',
          edition: 'edition',
          vttSrc: null,
          srtSrc: 'srtSrc',
          videoId: 'videoId',
          primary: true,
          vttAssetId: null,
          vttVersion: 1,
          srtAssetId: null,
          srtVersion: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      images: [
        {
          id: 'imageId',
          aspectRatio: ImageAspectRatio.hd,
          uploaded: true,
          userId: 'testUserId',
          uploadUrl: 'testUrl',
          createdAt: new Date(),
          updatedAt: new Date(),
          videoId: null,
          blurhash: null,
          blurhashAttemptedAt: null,
          teamId: null,
          isAi: null
        }
      ],
      cloudflareAssets: [
        {
          id: 'assetId',
          videoId: 'videoId',
          fileName: 'assetFileName',
          uploadUrl: 'assetUploadUrl',
          userId: 'testUserId',
          publicUrl: 'https://assets.jesusfilm.org/assetFileName',
          createdAt: new Date(),
          updatedAt: new Date(),
          contentType: 'application/octet-stream',
          contentLength: BigInt(0),
          originalFilename: null
        }
      ],
      videoEditions: [
        {
          id: 'edition',
          name: 'base',
          videoId: 'videoId',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ],
      variants: [
        {
          id: 'variantId2',
          hls: 'hlsUrl',
          languageId: 'languageId2',
          slug: 'slug2',
          videoId: 'videoId',
          edition: 'edition',
          dash: null,
          downloadable: true,
          duration: null,
          lengthInMilliseconds: null,
          share: null,
          published: true,
          muxVideoId: 'muxVideoId',
          masterUrl: 'masterUrl',
          masterWidth: 320,
          masterHeight: 180,
          assetId: null,
          brightcoveId: null,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        },
        {
          id: 'variantId1',
          hls: 'hlsUrl',
          languageId: 'languageId1',
          slug: 'slug1',
          videoId: 'videoId',
          edition: 'edition',
          dash: null,
          downloadable: true,
          duration: null,
          lengthInMilliseconds: null,
          share: null,
          published: false,
          muxVideoId: 'muxVideoId1',
          masterUrl: 'masterUrl1',
          masterWidth: 320,
          masterHeight: 180,
          assetId: null,
          brightcoveId: null,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ]
    }
  ]

  const video: Video = {
    id: 'videoId',
    label: 'behindTheScenes',
    primaryLanguageId: 'primaryLanguageId',
    published: true,
    slug: null,
    noIndex: null,
    childIds: [],
    availableLanguages: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    originId: null,
    locked: false,
    restrictDownloadPlatforms: [],
    restrictViewPlatforms: [],
    biblicallyAccuratePortrayal: null,
    gospelEndSeconds: null,
    gospelPresentation: null,
    gospelStartSeconds: null,
    opportunityToRespond: null,
    opportunityToRespondEndSeconds: null,
    personOfJesusDisplayed: null,
    validationComments: null,
    restrictTranslations: false,
    publishedAt: null
  }

  describe('videos', () => {
    const VIDEOS_QUERY = graphql(`
      query Videos(
        $languageId: ID
        $primary: Boolean
        $edition: String
        $offset: Int
        $limit: Int
        $where: VideosFilter
        $aspectRatio: ImageAspectRatio
        $input: VideoVariantFilter
      ) {
        videos(offset: $offset, limit: $limit, where: $where) {
          id
          bibleCitations {
            id
          }
          keywords(languageId: $languageId) {
            id
          }
          label
          primaryLanguageId
          locked
          title(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          snippet(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          description(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          studyQuestions(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          imageAlt(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          variantLanguages {
            id
          }
          variantLanguagesCount
          slug
          noIndex
          children {
            id
          }
          childrenCount
          parents {
            id
          }
          variantLanguagesWithSlug {
            slug
            language {
              id
            }
          }
          subtitles(
            languageId: $languageId
            primary: $primary
            edition: $edition
          ) {
            id
            languageId
            edition
            primary
            vttSrc
            srtSrc
            value
            language {
              id
            }
          }
          variant(languageId: $languageId) {
            id
          }
          variants(input: $input) {
            id
            language {
              id
            }
          }
          images(aspectRatio: $aspectRatio) {
            id
            aspectRatio
            url
          }
          cloudflareAssets {
            id
          }
          videoEditions {
            id
          }
        }
      }
    `)

    const result: ResultOf<typeof VIDEOS_QUERY>['videos'] = [
      {
        bibleCitations: [
          {
            id: 'bibleCitationId'
          }
        ],
        children: [
          {
            id: 'videoId1'
          },
          {
            id: 'videoId2'
          }
        ],
        childrenCount: 1,
        parents: [
          {
            id: 'videoId3'
          },
          {
            id: 'videoId4'
          }
        ],
        description: [
          {
            id: 'descriptionId',
            language: { id: 'languageId' },
            primary: true,
            value: 'value'
          }
        ],
        id: 'videoId',
        imageAlt: [
          {
            id: 'imageAltId',
            language: { id: 'languageId' },
            primary: true,
            value: 'value'
          }
        ],
        keywords: [{ id: 'keywordId' }],
        label: 'behindTheScenes',
        noIndex: null,
        primaryLanguageId: 'primaryLanguageId',
        slug: '',
        snippet: [
          {
            id: 'snippetId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        studyQuestions: [
          {
            id: 'studyQuestionId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        videoEditions: [{ id: 'edition' }],
        subtitles: [
          {
            edition: 'edition',
            id: 'subtitleId',
            languageId: 'languageId',
            primary: true,
            srtSrc: null,
            vttSrc: null,
            value: '',
            language: {
              id: 'languageId'
            }
          },
          {
            edition: 'edition',
            id: 'subtitleId1',
            languageId: 'languageId',
            primary: true,
            srtSrc: null,
            vttSrc: 'vttSrc',
            value: 'vttSrc',
            language: {
              id: 'languageId'
            }
          },
          {
            edition: 'edition',
            id: 'subtitleId2',
            languageId: 'languageId',
            primary: true,
            srtSrc: 'srtSrc',
            vttSrc: null,
            value: 'srtSrc',
            language: {
              id: 'languageId'
            }
          }
        ],
        title: [
          {
            id: 'titleId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        variant: { id: 'variantId' },
        variants: [
          {
            id: 'variantId2',
            language: {
              id: 'languageId2'
            }
          },
          {
            id: 'variantId1',
            language: {
              id: 'languageId1'
            }
          }
        ],
        variantLanguages: [{ id: 'languageId2' }, { id: 'languageId1' }],
        variantLanguagesCount: 2,
        variantLanguagesWithSlug: [
          {
            language: { id: 'languageId2' },
            slug: 'slug2'
          },
          {
            language: { id: 'languageId1' },
            slug: 'slug1'
          }
        ],
        images: [
          {
            id: 'imageId',
            aspectRatio: ImageAspectRatio.hd,
            url: `https://imagedelivery.net/${
              process.env.CLOUDFLARE_IMAGE_ACCOUNT ?? 'testAccount'
            }/imageId`
          }
        ],
        cloudflareAssets: [
          {
            id: 'assetId'
          }
        ],
        locked: false
      }
    ]

    it('should query videos', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      // overflow queries
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      const data = await client({
        document: VIDEOS_QUERY
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith({
        skip: 0,
        take: 100,
        where: {
          published: true,
          availableLanguages: { isEmpty: false }
        },
        include: {
          _count: {
            select: {
              children: {
                where: {
                  published: true
                }
              },
              variants: {
                where: {
                  published: true,
                  languageId: undefined
                }
              }
            }
          },
          variants: {
            select: {
              languageId: true
            },
            where: {
              published: true
            }
          },
          videoEditions: true,
          bibleCitation: {
            orderBy: {
              order: 'asc'
            }
          },
          cloudflareAssets: true,
          description: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          imageAlt: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          keywords: {
            where: {
              languageId: '529'
            }
          },
          parents: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          children: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          snippet: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          studyQuestions: {
            orderBy: {
              order: 'asc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          subtitles: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: undefined
            }
          },
          title: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          images: {
            where: { aspectRatio: undefined },
            orderBy: { aspectRatio: 'desc' }
          }
        }
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith({
        include: {
          variants: {
            where: {
              published: true
            }
          }
        },
        where: {
          id: 'videoId'
        }
      })
      expect(data).toHaveProperty('data.videos', result)
    })

    it('should query videoVariants without default values', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce([
        { ...videos[0], slug: 'slug', noIndex: true }
      ])
      // overflow queries
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce(null)

      const data = await client({
        document: VIDEOS_QUERY,
        variables: {
          languageId: '987'
        }
      })
      expect(data).toHaveProperty('data.videos', [
        {
          ...result[0],
          slug: 'slug',
          noIndex: true,
          variant: null
        }
      ])
    })

    it('should query videoVariants with variables', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      // overflow queries
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      const data = await client({
        document: VIDEOS_QUERY,
        variables: {
          languageId: '987',
          primary: false,
          edition: 'edition',
          offset: 10,
          limit: 20,
          where: {
            title: 'Jesus'
          },
          aspectRatio: ImageAspectRatio.hd
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith({
        skip: 10,
        take: 20,
        where: {
          published: true,
          availableLanguages: { isEmpty: false },
          title: {
            some: {
              value: {
                search: 'Jesus'
              }
            }
          }
        },
        include: {
          _count: {
            select: {
              children: {
                where: {
                  published: true
                }
              },
              variants: {
                where: {
                  published: true,
                  languageId: undefined
                }
              }
            }
          },
          variants: {
            select: {
              languageId: true
            },
            where: {
              published: true
            }
          },
          videoEditions: true,
          bibleCitation: {
            orderBy: {
              order: 'asc'
            }
          },
          cloudflareAssets: true,
          description: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          imageAlt: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          keywords: {
            where: {
              languageId: '987'
            }
          },
          parents: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          children: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          snippet: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          studyQuestions: {
            orderBy: {
              order: 'asc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          subtitles: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '987'
                },
                {
                  primary: false
                },
                {
                  edition: 'edition'
                }
              ]
            }
          },
          title: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          images: {
            where: {
              aspectRatio: ImageAspectRatio.hd
            },
            orderBy: { aspectRatio: 'desc' }
          }
        }
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith({
        include: {
          variants: {
            where: {
              published: true
            }
          }
        },
        where: {
          id: 'videoId'
        }
      })
      expect(data).toHaveProperty('data.videos', result)
    })

    it('should query videoVariants with different variable precedence', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      // overflow queries
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant - test the precedence logic
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      const data = await client({
        document: VIDEOS_QUERY,
        variables: {
          languageId: '987'
        }
      })
      expect(data).toHaveProperty('data.videos', result)
    })

    it('should query video.variants with video variant filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariants($input: VideoVariantFilter!) {
            videos {
              id
              variants(input: $input) {
                id
              }
            }
          }
        `),
        variables: {
          input: {
            languageId: '987',
            onlyPublished: false
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            variants: {
              where: {
                published: undefined,
                languageId: '987'
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variants: [
            {
              id: 'variantId2'
            },
            {
              id: 'variantId1'
            }
          ]
        }
      ])
    })

    it('should query video.variants with languageId in filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariants($input: VideoVariantFilter!) {
            videos {
              id
              variants(input: $input) {
                id
              }
            }
          }
        `),
        variables: {
          input: {
            languageId: '987'
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            variants: {
              where: {
                published: true,
                languageId: '987'
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variants: [
            {
              id: 'variantId2'
            },
            {
              id: 'variantId1'
            }
          ]
        }
      ])
    })

    it('should query video.variantLanguagesCount with video variant filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariantLanguagesCount($input: VideoVariantFilter!) {
            videos {
              id
              variantLanguagesCount(input: $input)
            }
          }
        `),
        variables: {
          input: {
            languageId: '987',
            onlyPublished: false
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            _count: {
              select: {
                variants: {
                  where: {
                    published: undefined,
                    languageId: '987'
                  }
                }
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variantLanguagesCount: 2
        }
      ])
    })

    it('should query video.variantLanguagesCount with languageId in filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariantLanguagesCount($input: VideoVariantFilter!) {
            videos {
              id
              variantLanguagesCount(input: $input)
            }
          }
        `),
        variables: {
          input: {
            languageId: '987'
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            _count: {
              select: {
                variants: {
                  where: {
                    published: true,
                    languageId: '987'
                  }
                }
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variantLanguagesCount: 2
        }
      ])
    })

    it('should query video.variantLanguages filtered to published variants', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      await client({
        document: graphql(`
          query VideoWithVariantLanguages {
            videos {
              id
              variantLanguages {
                id
              }
            }
          }
        `)
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            variants: {
              select: {
                languageId: true
              },
              where: {
                published: true
              }
            }
          }
        })
      )
    })

    it('should only return the published variant language when a video has one published and one unpublished variant', async () => {
      const videoWithOnlyPublishedVariant: VideoAndIncludes = {
        ...videos[0],
        // simulates prisma applying the resolver's published: true filter
        variants: videos[0].variants.filter(({ published }) => published)
      }
      prismaMock.video.findMany.mockResolvedValueOnce([
        videoWithOnlyPublishedVariant
      ])

      const data = await client({
        document: graphql(`
          query VideoWithVariantLanguages {
            videos {
              id
              variantLanguages {
                id
              }
            }
          }
        `)
      })
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variantLanguages: [{ id: 'languageId2' }]
        }
      ])
    })

    it('should query video.variantLanguagesWithSlug with video variant filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariantLanguagesWithSlug($input: VideoVariantFilter!) {
            videos {
              id
              variantLanguagesWithSlug(input: $input) {
                slug
              }
            }
          }
        `),
        variables: {
          input: {
            languageId: '987',
            onlyPublished: false
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            variants: {
              select: {
                languageId: true,
                slug: true
              },
              where: {
                published: undefined,
                languageId: '987'
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variantLanguagesWithSlug: [
            {
              slug: 'slug2'
            },
            {
              slug: 'slug1'
            }
          ]
        }
      ])
    })

    it('should query video.variantLanguagesWithSlug with languageId in filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)

      const data = await client({
        document: graphql(`
          query VideoWithVariantLanguagesWithSlug($input: VideoVariantFilter!) {
            videos {
              id
              variantLanguagesWithSlug(input: $input) {
                slug
              }
            }
          }
        `),
        variables: {
          input: {
            languageId: '987'
          }
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            variants: {
              select: {
                languageId: true,
                slug: true
              },
              where: {
                published: true,
                languageId: '987'
              }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          variantLanguagesWithSlug: [
            {
              slug: 'slug2'
            },
            {
              slug: 'slug1'
            }
          ]
        }
      ])
    })

    it('should filter out videos with empty availableLanguages in public query', async () => {
      const videosWithAndWithoutLanguages: VideoAndIncludes[] = [
        {
          ...videos[0],
          id: 'video-with-languages',
          availableLanguages: ['en', 'es']
        },
        {
          ...videos[0],
          id: 'video-without-languages',
          availableLanguages: []
        }
      ]

      prismaMock.video.findMany.mockResolvedValueOnce([
        videosWithAndWithoutLanguages[0]
      ])

      const data = await client({
        document: graphql(`
          query VideosWithAvailableLanguages {
            videos {
              id
              availableLanguages
            }
          }
        `)
      })

      // Verify that the query includes the availableLanguages filter
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            published: true,
            availableLanguages: { isEmpty: false }
          })
        })
      )

      // Verify only video with languages is returned
      expect(data).toHaveProperty('data.videos', [
        {
          id: 'video-with-languages',
          availableLanguages: ['en', 'es']
        }
      ])
    })

    it('should filter children and parents by availableLanguages', async () => {
      // Mock with only filtered data (as Prisma would return after applying where filters)
      const videoWithFilteredRelations: VideoAndIncludes[] = [
        {
          ...videos[0],
          children: [
            {
              id: 'child-with-languages',
              published: true,
              availableLanguages: ['en']
            } as unknown as Video
          ],
          parents: [
            {
              id: 'parent-with-languages',
              published: true,
              availableLanguages: ['en']
            } as unknown as Video
          ]
        }
      ]

      prismaMock.video.findMany.mockResolvedValueOnce(
        videoWithFilteredRelations
      )

      const data = await client({
        document: graphql(`
          query VideosWithFilteredRelations {
            videos {
              id
              children {
                id
              }
              parents {
                id
              }
            }
          }
        `)
      })

      // Verify that children and parents are filtered by availableLanguages
      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            children: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            },
            parents: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            }
          })
        })
      )

      expect(data).toHaveProperty('data.videos', [
        {
          id: 'videoId',
          children: [{ id: 'child-with-languages' }],
          parents: [{ id: 'parent-with-languages' }]
        }
      ])
    })

    it('should include unpublished/incomplete children for an authenticated publisher on videos-admin', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc7 (TS2740) requires the full VideoVariant shape here even though editor tsc does not
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userMediaRoleId',
        userId: 'testUserId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const videosAdminClient = getClient({
        headers: {
          authorization: 'token',
          'x-graphql-client-name': 'videos-admin'
        }
      })

      await videosAdminClient({
        document: VIDEOS_QUERY
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            children: {
              where: expect.not.objectContaining({
                published: true,
                availableLanguages: { isEmpty: false }
              })
            }
          })
        })
      )
    })

    it('should include unpublished/incomplete parents for an authenticated publisher on videos-admin', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc7 (TS2740) requires the full VideoVariant shape here even though editor tsc does not
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userMediaRoleId',
        userId: 'testUserId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const videosAdminClient = getClient({
        headers: {
          authorization: 'token',
          'x-graphql-client-name': 'videos-admin'
        }
      })

      await videosAdminClient({
        document: VIDEOS_QUERY
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            parents: {
              where: expect.not.objectContaining({
                published: true,
                availableLanguages: { isEmpty: false }
              })
            }
          })
        })
      )
    })

    it('should not spoof videos-admin access via the client-name header alone, without publisher auth', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc7 (TS2740) requires the full VideoVariant shape here even though editor tsc does not
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      const spoofedClient = getClient({
        headers: {
          'x-graphql-client-name': 'videos-admin'
        }
      })

      await spoofedClient({
        document: VIDEOS_QUERY
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            children: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            },
            parents: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            }
          })
        })
      )
    })

    it('should not grant videos-admin access to an authenticated caller without the publisher role', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc7 (TS2740) requires the full VideoVariant shape here even though editor tsc does not
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userMediaRoleId',
        userId: 'testUserId',
        roles: ['shortLinkEditor'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const nonPublisherClient = getClient({
        headers: {
          authorization: 'token',
          'x-graphql-client-name': 'videos-admin'
        }
      })

      await nonPublisherClient({
        document: VIDEOS_QUERY
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            children: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            },
            parents: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            }
          })
        })
      )
    })

    it('should keep children filters for non videos-admin clients', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      const nonAdminClient = getClient({
        headers: {
          'x-graphql-client-name': 'test-client'
        }
      })

      await nonAdminClient({
        document: VIDEOS_QUERY
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            children: {
              where: {
                published: true,
                availableLanguages: { isEmpty: false }
              }
            }
          })
        })
      )
    })

    it('should query videos with updatedAt filter', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)

      await client({
        document: VIDEOS_QUERY,
        variables: {
          where: {
            updatedAt: { gte: '2025-01-01T00:00:00.000Z' }
          }
        }
      })

      expect(prismaMock.video.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            published: true,
            availableLanguages: { isEmpty: false },
            updatedAt: { gte: new Date('2025-01-01T00:00:00.000Z') }
          })
        })
      )
    })
  })

  describe('video', () => {
    const VIDEO_QUERY = graphql(`
      query Video($id: ID!, $idType: IdType) {
        video(id: $id, idType: $idType) {
          id
        }
      }
    `)

    it('should query video', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce(video)
      const data = await client({
        document: VIDEO_QUERY,
        variables: {
          id: 'videoId'
        }
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith({
        where: {
          id: 'videoId',
          published: true,
          availableLanguages: { isEmpty: false }
        }
      })
      expect(data).toHaveProperty('data.video', { id: 'videoId' })
    })

    it('should query video by slug', async () => {
      prismaMock.video.findFirstOrThrow.mockResolvedValueOnce(video)
      const data = await client({
        document: VIDEO_QUERY,
        variables: {
          id: 'slug',
          idType: 'slug'
        }
      })
      expect(prismaMock.video.findFirstOrThrow).toHaveBeenCalledWith({
        where: {
          published: true,
          availableLanguages: { isEmpty: false },
          variants: { some: { slug: 'slug' } }
        }
      })
      expect(data).toHaveProperty('data.video', { id: 'videoId' })
    })

    it('should redirect to the video by its VideoSlug alias when queried by a stale slug', async () => {
      // Simulates the real failure mode: after a rename, no variant's slug
      // matches the old full slug anymore, so the direct lookup 404s.
      prismaMock.video.findFirstOrThrow.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('No Video found', {
          code: 'P2025',
          clientVersion: 'prismaVersion'
        })
      )
      prismaMock.videoSlug.findUnique.mockResolvedValueOnce({
        videoId: 'videoId',
        video: { slug: 'new-slug' }
      } as any)
      prismaMock.video.findFirstOrThrow.mockResolvedValueOnce({
        ...video,
        slug: 'new-slug'
      })
      prismaMock.videoVariant.findFirst.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      const data = await client({
        document: graphql(`
          query VideoVariantAfterRename($id: ID!, $idType: IdType) {
            video(id: $id, idType: $idType) {
              id
              variant {
                id
              }
            }
          }
        `),
        variables: {
          id: 'old-slug/english',
          idType: 'slug'
        }
      })
      expect(prismaMock.videoSlug.findUnique).toHaveBeenCalledWith({
        where: { value: 'old-slug' },
        select: { videoId: true, video: { select: { slug: true } } }
      })
      expect(prismaMock.video.findFirstOrThrow).toHaveBeenLastCalledWith({
        where: {
          id: 'videoId',
          variants: { some: { slug: 'new-slug/english' } },
          published: true,
          availableLanguages: { isEmpty: false }
        }
      })
      expect(prismaMock.video.findUnique).not.toHaveBeenCalled()
      expect(prismaMock.videoVariant.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            videoId: 'videoId',
            slug: 'new-slug/english',
            published: true
          }
        })
      )
      expect(data).toHaveProperty('data.video.id', 'videoId')
      expect(data).toHaveProperty('data.video.variant', { id: 'variantId' })
    })

    it('should throw not found when a stale slug names a language the video has no variant in', async () => {
      const notFound = new Prisma.PrismaClientKnownRequestError(
        'No Video found',
        { code: 'P2025', clientVersion: 'prismaVersion' }
      )
      prismaMock.video.findFirstOrThrow
        .mockRejectedValueOnce(notFound)
        .mockRejectedValueOnce(notFound)
      prismaMock.videoSlug.findUnique.mockResolvedValueOnce({
        videoId: 'videoId',
        video: { slug: 'new-slug' }
      } as any)
      const data = await client({
        document: VIDEO_QUERY,
        variables: {
          id: 'old-slug/no-such-language',
          idType: 'slug'
        }
      })
      expect(prismaMock.video.findFirstOrThrow).toHaveBeenLastCalledWith({
        where: {
          id: 'videoId',
          variants: { some: { slug: 'new-slug/no-such-language' } },
          published: true,
          availableLanguages: { isEmpty: false }
        }
      })
      expect(data).toHaveProperty('errors', [
        expect.objectContaining({
          message: 'Video not found with id slug:old-slug/no-such-language'
        })
      ])
    })

    it('should throw not found when the stale slug has no VideoSlug alias', async () => {
      prismaMock.video.findFirstOrThrow.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('No Video found', {
          code: 'P2025',
          clientVersion: 'prismaVersion'
        })
      )
      prismaMock.videoSlug.findUnique.mockResolvedValueOnce(null)
      const data = await client({
        document: VIDEO_QUERY,
        variables: {
          id: 'unknown-slug/english',
          idType: 'slug'
        }
      })
      expect(data).toHaveProperty('errors', [
        expect.objectContaining({
          message: 'Video not found with id slug:unknown-slug/english'
        })
      ])
    })

    it('should query previousSlugs newest first', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce({
        ...video,
        previousSlugs: [
          { value: 'newer-old-slug' },
          { value: 'older-old-slug' }
        ]
      } as unknown as Video)
      const PREVIOUS_SLUGS_QUERY = graphql(`
        query VideoPreviousSlugs($id: ID!) {
          video(id: $id) {
            previousSlugs
          }
        }
      `)
      const data = await client({
        document: PREVIOUS_SLUGS_QUERY,
        variables: { id: 'videoId' }
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            previousSlugs: {
              select: { value: true },
              orderBy: { createdAt: 'desc' }
            }
          }
        })
      )
      expect(data).toHaveProperty('data.video.previousSlugs', [
        'newer-old-slug',
        'older-old-slug'
      ])
    })

    it('should return empty previousSlugs when there are none', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce({
        ...video,
        previousSlugs: []
      } as unknown as Video)
      const data = await client({
        document: graphql(`
          query VideoNoPreviousSlugs($id: ID!) {
            video(id: $id) {
              previousSlugs
            }
          }
        `),
        variables: { id: 'videoId' }
      })
      expect(data).toHaveProperty('data.video.previousSlugs', [])
    })

    it('should throw error when not found', async () => {
      prismaMock.video.findFirstOrThrow.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('No Video found', {
          code: 'P2025',
          clientVersion: 'prismaVersion'
        })
      )
      const data = await client({
        document: VIDEO_QUERY,
        variables: {
          id: 'slug',
          idType: 'slug'
        }
      })

      expect(data).toHaveProperty('errors', [
        expect.objectContaining({
          message: 'Video not found with id slug:slug'
        })
      ])
    })
  })

  describe('videosCount', () => {
    const VIDEO_COUNT = graphql(`
      query VideoCount($where: VideosFilter) {
        videosCount(where: $where)
      }
    `)

    it('should return a count of videos', async () => {
      prismaMock.video.count.mockResolvedValueOnce(1)
      const data = await client({
        document: VIDEO_COUNT,
        variables: {
          where: null
        }
      })
      expect(prismaMock.video.count).toHaveBeenCalledWith({
        where: {
          published: true,
          availableLanguages: { isEmpty: false },
          id: undefined,
          label: undefined,
          locked: undefined,
          subtitles: undefined,
          title: undefined,
          variants: undefined
        }
      })
      expect(data).toHaveProperty('data.videosCount', 1)
    })

    it('should return a count of videos with where', async () => {
      prismaMock.video.count.mockResolvedValueOnce(1)
      const data = await client({
        document: VIDEO_COUNT,
        variables: {
          where: {
            title: 'Jesus'
          }
        }
      })
      expect(prismaMock.video.count).toHaveBeenCalledWith({
        where: {
          id: undefined,
          label: undefined,
          locked: undefined,
          published: true,
          availableLanguages: { isEmpty: false },
          subtitles: undefined,
          title: { some: { value: { search: 'Jesus' } } },
          variants: undefined
        }
      })
      expect(data).toHaveProperty('data.videosCount', 1)
    })

    it('should return a count of videos with updatedAt filter', async () => {
      prismaMock.video.count.mockResolvedValueOnce(5)
      const data = await client({
        document: VIDEO_COUNT,
        variables: {
          where: {
            updatedAt: { gte: '2025-01-01T00:00:00.000Z' }
          }
        }
      })
      expect(prismaMock.video.count).toHaveBeenCalledWith({
        where: {
          id: undefined,
          label: undefined,
          locked: undefined,
          published: true,
          availableLanguages: { isEmpty: false },
          title: undefined,
          variants: undefined,
          updatedAt: { gte: new Date('2025-01-01T00:00:00.000Z') }
        }
      })
      expect(data).toHaveProperty('data.videosCount', 5)
    })
  })

  describe('adminVideos', () => {
    const ADMIN_VIDEOS_QUERY = graphql(`
      query AdminVideos(
        $languageId: ID
        $primary: Boolean
        $edition: String
        $offset: Int
        $limit: Int
        $where: VideosFilter
        $aspectRatio: ImageAspectRatio
      ) {
        adminVideos(offset: $offset, limit: $limit, where: $where) {
          id
          bibleCitations {
            id
          }
          keywords(languageId: $languageId) {
            id
          }
          label
          primaryLanguageId
          title(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          snippet(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          description(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          studyQuestions(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          imageAlt(languageId: $languageId, primary: $primary) {
            id
            value
            primary
            language {
              id
            }
          }
          variantLanguages {
            id
          }
          variantLanguagesCount
          slug
          noIndex
          children {
            id
          }
          childrenCount
          parents {
            id
          }
          variantLanguagesWithSlug {
            slug
            language {
              id
            }
          }
          subtitles(
            languageId: $languageId
            primary: $primary
            edition: $edition
          ) {
            id
            languageId
            edition
            primary
            vttSrc
            srtSrc
            value
            language {
              id
            }
          }
          variant(languageId: $languageId) {
            id
          }
          images(aspectRatio: $aspectRatio) {
            id
            aspectRatio
          }
        }
      }
    `)

    const result: ResultOf<typeof ADMIN_VIDEOS_QUERY>['adminVideos'] = [
      {
        bibleCitations: [
          {
            id: 'bibleCitationId'
          }
        ],
        children: [
          {
            id: 'videoId1'
          },
          {
            id: 'videoId2'
          }
        ],
        childrenCount: 1,
        parents: [
          {
            id: 'videoId3'
          },
          {
            id: 'videoId4'
          }
        ],
        description: [
          {
            id: 'descriptionId',
            language: { id: 'languageId' },
            primary: true,
            value: 'value'
          }
        ],
        id: 'videoId',
        imageAlt: [
          {
            id: 'imageAltId',
            language: { id: 'languageId' },
            primary: true,
            value: 'value'
          }
        ],
        keywords: [{ id: 'keywordId' }],
        label: 'behindTheScenes',
        noIndex: null,
        primaryLanguageId: 'primaryLanguageId',
        slug: '',
        snippet: [
          {
            id: 'snippetId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        studyQuestions: [
          {
            id: 'studyQuestionId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        subtitles: [
          {
            edition: 'edition',
            id: 'subtitleId',
            languageId: 'languageId',
            primary: true,
            srtSrc: null,
            vttSrc: null,
            value: '',
            language: {
              id: 'languageId'
            }
          },
          {
            edition: 'edition',
            id: 'subtitleId1',
            languageId: 'languageId',
            primary: true,
            srtSrc: null,
            vttSrc: 'vttSrc',
            value: 'vttSrc',
            language: {
              id: 'languageId'
            }
          },
          {
            edition: 'edition',
            id: 'subtitleId2',
            languageId: 'languageId',
            primary: true,
            srtSrc: 'srtSrc',
            vttSrc: null,
            value: 'srtSrc',
            language: {
              id: 'languageId'
            }
          }
        ],
        title: [
          {
            id: 'titleId',
            language: {
              id: 'languageId'
            },
            primary: true,
            value: 'value'
          }
        ],
        variant: { id: 'variantId' },
        variantLanguages: [{ id: 'languageId2' }, { id: 'languageId1' }],
        variantLanguagesCount: 2,
        variantLanguagesWithSlug: [
          {
            language: { id: 'languageId2' },
            slug: 'slug2'
          },
          {
            language: { id: 'languageId1' },
            slug: 'slug1'
          }
        ],
        images: [
          {
            id: 'imageId',
            aspectRatio: ImageAspectRatio.hd
          }
        ]
      }
    ]

    it('should query videos', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEOS_QUERY
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith({
        skip: 0,
        take: 100,
        where: {},
        include: {
          _count: {
            select: {
              children: {
                where: {
                  published: true
                }
              },
              variants: {
                where: {
                  published: true,
                  languageId: undefined
                }
              }
            }
          },
          variants: {
            select: {
              languageId: true
            },
            where: {
              published: true
            }
          },
          bibleCitation: {
            orderBy: {
              order: 'asc'
            }
          },
          description: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          imageAlt: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          keywords: {
            where: {
              languageId: '529'
            }
          },
          parents: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          children: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          snippet: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          studyQuestions: {
            orderBy: {
              order: 'asc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          subtitles: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: undefined
            }
          },
          title: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '529'
                }
              ]
            }
          },
          images: {
            where: { aspectRatio: undefined },
            orderBy: { aspectRatio: 'desc' }
          }
        }
      })
      expect(data).toHaveProperty('data.adminVideos', result)
    })

    it('should query videoVariants without default values', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce([
        { ...videos[0], slug: 'slug', noIndex: true }
      ])
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce(null)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const data = await authClient({
        document: ADMIN_VIDEOS_QUERY,
        variables: {
          languageId: '987'
        }
      })
      expect(data).toHaveProperty('data.adminVideos', [
        { ...result[0], slug: 'slug', noIndex: true, variant: null }
      ])
    })

    it('should query videoVariants with variables', async () => {
      prismaMock.video.findMany.mockResolvedValueOnce(videos)
      prismaMock.video.findUniqueOrThrow.mockResolvedValue(videos[0])
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      // variant
      prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
        id: 'variantId'
      } as unknown as VideoVariant)
      const data = await authClient({
        document: ADMIN_VIDEOS_QUERY,
        variables: {
          languageId: '987',
          primary: false,
          edition: 'edition',
          offset: 10,
          limit: 20,
          where: {
            title: 'Jesus'
          },
          aspectRatio: ImageAspectRatio.hd
        }
      })
      expect(prismaMock.video.findMany).toHaveBeenCalledWith({
        skip: 10,
        take: 20,
        where: {
          title: {
            some: {
              value: {
                search: 'Jesus'
              }
            }
          }
        },
        include: {
          _count: {
            select: {
              children: {
                where: {
                  published: true
                }
              },
              variants: {
                where: {
                  published: true,
                  languageId: undefined
                }
              }
            }
          },
          bibleCitation: {
            orderBy: {
              order: 'asc'
            }
          },
          children: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          parents: {
            where: {
              published: true,
              availableLanguages: { isEmpty: false }
            }
          },
          description: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          variants: {
            select: {
              languageId: true
            },
            where: {
              published: true
            }
          },
          imageAlt: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          keywords: {
            where: {
              languageId: '987'
            }
          },
          snippet: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          studyQuestions: {
            orderBy: {
              order: 'asc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          subtitles: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  languageId: '987'
                },
                {
                  primary: false
                },
                {
                  edition: 'edition'
                }
              ]
            }
          },
          title: {
            orderBy: {
              primary: 'desc'
            },
            where: {
              OR: [
                {
                  primary: false
                },
                {
                  languageId: '987'
                }
              ]
            }
          },
          images: {
            where: {
              aspectRatio: ImageAspectRatio.hd
            },
            orderBy: { aspectRatio: 'desc' }
          }
        }
      })
      expect(data).toHaveProperty('data.adminVideos', result)
    })

    it('should fail if not publisher', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: [],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEOS_QUERY
      })
      expect(data).toHaveProperty('data', null)
    })
  })

  describe('adminVideo', () => {
    const ADMIN_VIDEO_QUERY = graphql(`
      query AdminVideo($id: ID!, $idType: IdType) {
        adminVideo(id: $id, idType: $idType) {
          id
        }
      }
    `)

    const video: Video = {
      id: 'videoId',
      label: 'behindTheScenes',
      primaryLanguageId: 'primaryLanguageId',
      published: true,
      slug: null,
      noIndex: null,
      childIds: [],
      availableLanguages: [],
      originId: null,
      locked: false,
      restrictDownloadPlatforms: [],
      restrictViewPlatforms: [],
      biblicallyAccuratePortrayal: null,
      gospelEndSeconds: null,
      gospelPresentation: null,
      gospelStartSeconds: null,
      opportunityToRespond: null,
      opportunityToRespondEndSeconds: null,
      personOfJesusDisplayed: null,
      validationComments: null,
      restrictTranslations: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    }

    it('should query video', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce(video)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEO_QUERY,
        variables: {
          id: 'videoId'
        }
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith({
        where: {
          id: 'videoId'
        }
      })
      expect(data).toHaveProperty('data.adminVideo', { id: 'videoId' })
    })

    it('should query video by slug', async () => {
      prismaMock.video.findFirstOrThrow.mockResolvedValueOnce(video)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEO_QUERY,
        variables: {
          id: 'slug',
          idType: 'slug'
        }
      })
      expect(prismaMock.video.findFirstOrThrow).toHaveBeenCalledWith({
        where: {
          variants: { some: { slug: 'slug' } }
        }
      })
      expect(data).toHaveProperty('data.adminVideo', { id: 'videoId' })
    })

    it('should redirect to the video by its VideoSlug alias when queried by a stale slug', async () => {
      prismaMock.video.findFirstOrThrow.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('No Video found', {
          code: 'P2025',
          clientVersion: 'prismaVersion'
        })
      )
      prismaMock.videoSlug.findUnique.mockResolvedValueOnce({
        videoId: 'videoId',
        video: { slug: 'new-slug' }
      } as any)
      prismaMock.video.findFirstOrThrow.mockResolvedValueOnce({
        ...video,
        slug: 'new-slug'
      })
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEO_QUERY,
        variables: {
          id: 'old-slug/english',
          idType: 'slug'
        }
      })
      expect(prismaMock.videoSlug.findUnique).toHaveBeenCalledWith({
        where: { value: 'old-slug' },
        select: { videoId: true, video: { select: { slug: true } } }
      })
      expect(prismaMock.video.findFirstOrThrow).toHaveBeenLastCalledWith({
        where: {
          id: 'videoId',
          variants: { some: { slug: 'new-slug/english' } }
        }
      })
      expect(data).toHaveProperty('data.adminVideo', { id: 'videoId' })
    })

    it('should fail if not publisher', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: [],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await authClient({
        document: ADMIN_VIDEO_QUERY,
        variables: {
          id: 'slug',
          idType: 'slug'
        }
      })
      expect(data).toHaveProperty('data', null)
    })
  })

  describe('adminVideosCount', () => {
    const ADMIN_VIDEO_COUNT = graphql(`
      query AdminVideoCount($where: VideosFilter) {
        adminVideosCount(where: $where)
      }
    `)

    it('should return a count of videos', async () => {
      prismaMock.video.count.mockResolvedValueOnce(1)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const data = await authClient({
        document: ADMIN_VIDEO_COUNT,
        variables: {
          where: null
        }
      })
      expect(prismaMock.video.count).toHaveBeenCalledWith({
        where: {}
      })
      expect(data).toHaveProperty('data.adminVideosCount', 1)
    })

    it('should return a count of videos with where', async () => {
      prismaMock.video.count.mockResolvedValueOnce(1)
      prismaMock.userMediaRole.findUnique.mockResolvedValueOnce({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const data = await authClient({
        document: ADMIN_VIDEO_COUNT,
        variables: {
          where: {
            title: 'Jesus'
          }
        }
      })
      expect(prismaMock.video.count).toHaveBeenCalledWith({
        where: {
          id: undefined,
          label: undefined,
          published: undefined,
          title: { some: { value: { search: 'Jesus' } } },
          variants: undefined
        }
      })
      expect(data).toHaveProperty('data.adminVideosCount', 1)
    })

    describe('getLanguageIdFromInfo', () => {
      it('should return languageId from info when object', () => {
        const parentId = 'videoId'
        const info = {
          variableValues: {
            456: [
              {
                id: 'notVideoId',
                primaryLanguageId: 'notPrimaryLanguageId'
              }
            ],
            abc: [
              {
                id: 'videoId',
                primaryLanguageId: 'primaryLanguageId'
              }
            ]
          }
        }
        expect(getLanguageIdFromInfo(info, parentId)).toBe('primaryLanguageId')
      })

      it('should return languageId from info when array', () => {
        const parentId = 'videoId'
        const info = {
          variableValues: [
            [
              {
                id: 'notVideoId',
                primaryLanguageId: 'notPrimaryLanguageId'
              }
            ],
            [
              {
                id: 'videoId',
                primaryLanguageId: 'primaryLanguageId'
              }
            ]
          ]
        }
        expect(getLanguageIdFromInfo(info, parentId)).toBe('primaryLanguageId')
      })
    })
  })

  describe('mutations', () => {
    describe('videoCreate', () => {
      const CREATE_VIDEO_MUTATION = graphql(`
        mutation CreateVideo($input: VideoCreateInput!) {
          videoCreate(input: $input) {
            id
          }
        }
      `)

      beforeEach(() => {
        // videoCreate locks the claimed slug and rechecks it inside an
        // interactive transaction - hand the callback prismaMock so its
        // tx.* calls land on the same spies the tests assert against.
        prismaMock.$transaction.mockImplementation(
          async (transaction: (tx: typeof prismaMock) => Promise<unknown>) =>
            await transaction(prismaMock)
        )
      })

      it('should reject a slug that is an alias of a different video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.videoSlug.findUnique.mockResolvedValue({
          id: 'aliasId',
          value: 'slug',
          videoId: 'other',
          createdAt: new Date()
        })
        const result = await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })
        expect(prismaMock.video.create).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should catch a slug claimed by another video between the pre-check and the write', async () => {
        // Same TOCTOU as videoUpdate: the unlocked pre-check sees no alias,
        // but another video's create/rename for the same slug value lands
        // before this one acquires the slug's advisory lock. The locked
        // recheck, run just before the write, must still catch it.
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.videoSlug.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'aliasId',
            value: 'slug',
            videoId: 'other',
            createdAt: new Date()
          })

        const result = await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })

        expect(prismaMock.videoSlug.findUnique).toHaveBeenCalledTimes(2)
        expect(prismaMock.video.create).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should create video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.create.mockResolvedValue({
          id: 'id',
          label: VideoLabel.featureFilm,
          primaryLanguageId: 'primaryLanguageId',
          published: true,
          slug: 'slug',
          noIndex: true,
          childIds: [],
          availableLanguages: [],
          originId: 'originId'
        } as unknown as Video)
        const result = await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })
        expect(prismaMock.video.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            label: 'featureFilm',
            primaryLanguageId: 'primaryLanguageId',
            published: true,
            publishedAt: expect.any(Date),
            slug: 'slug',
            noIndex: true,
            childIds: [],
            originId: 'originId'
          }
        })
        expect(result).toHaveProperty('data.videoCreate', {
          id: 'id'
        })
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'id',
          expect.objectContaining({ syncVideoRecord: true }),
          expect.anything()
        )
      })

      it('should fail if not publisher', async () => {
        const result = await client({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })
        expect(result).toHaveProperty('data', null)
      })

      it('should reject a non-public-style slug', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })

        const result = await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'Nua_Know_God',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })

        expect(prismaMock.video.create).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(
          'errors' in result ? result.errors?.[0]?.message : undefined
        ).toBe(
          'Slug must be lowercase, with words separated by hyphens (e.g. "jesus-walks-on-water")'
        )
      })

      it('should create video with publishedAt when published is true', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.create.mockResolvedValue({
          id: 'id',
          label: VideoLabel.featureFilm,
          primaryLanguageId: 'primaryLanguageId',
          published: true,
          slug: 'slug',
          noIndex: true,
          childIds: [],
          availableLanguages: [],
          originId: 'originId',
          publishedAt: new Date()
        } as unknown as Video)

        await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })

        expect(prismaMock.video.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            label: 'featureFilm',
            primaryLanguageId: 'primaryLanguageId',
            published: true,
            publishedAt: expect.any(Date),
            slug: 'slug',
            noIndex: true,
            childIds: [],
            originId: 'originId'
          }
        })
      })

      it('should create video without publishedAt when published is false', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.create.mockResolvedValue({
          id: 'id',
          label: VideoLabel.featureFilm,
          primaryLanguageId: 'primaryLanguageId',
          published: false,
          slug: 'slug',
          noIndex: true,
          childIds: [],
          availableLanguages: [],
          originId: 'originId',
          publishedAt: null
        } as unknown as Video)

        await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.featureFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: false,
              slug: 'slug',
              noIndex: true,
              childIds: [],
              originId: 'originId'
            }
          }
        })

        expect(prismaMock.video.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            label: 'featureFilm',
            primaryLanguageId: 'primaryLanguageId',
            published: false,
            publishedAt: undefined,
            slug: 'slug',
            noIndex: true,
            childIds: [],
            originId: 'originId'
          }
        })
      })

      it('stores only child IDs that resolve to an existing video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findMany.mockResolvedValue([{ id: 'child1' }] as any)
        prismaMock.video.create.mockResolvedValue({
          id: 'id',
          label: VideoLabel.shortFilm,
          primaryLanguageId: 'primaryLanguageId',
          published: true,
          slug: 'slug',
          noIndex: true,
          childIds: ['child1'],
          availableLanguages: [],
          originId: 'originId'
        } as unknown as Video)

        await authClient({
          document: CREATE_VIDEO_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.shortFilm,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: ['child1', 'missing-child'],
              originId: 'originId'
            }
          }
        })

        expect(prismaMock.video.create).toHaveBeenCalledWith({
          data: {
            id: 'id',
            label: 'shortFilm',
            primaryLanguageId: 'primaryLanguageId',
            published: true,
            publishedAt: expect.any(Date),
            slug: 'slug',
            noIndex: true,
            childIds: ['child1'],
            originId: 'originId',
            children: { connect: [{ id: 'child1' }] }
          }
        })
      })
    })

    describe('videoUpdate', () => {
      const VIDEO_UPDATE_MUTATION = graphql(`
        mutation VideoUpdate($input: VideoUpdateInput!) {
          videoUpdate(input: $input) {
            id
          }
        }
      `)

      function mockExistingVideoIds(videos: Array<{ id: string }>): void {
        prismaMock.video.findMany.mockImplementation(((args: any) =>
          Promise.resolve(args?.where?.childIds != null ? [] : videos)) as any)
      }

      beforeEach(() => {
        mockedUpdateVideoAvailableLanguages.mockClear()
        mockedUpdateParentCollectionLanguages.mockClear()
        // videoUpdate now runs the slug-rename write as an interactive
        // transaction (locking the slug value first), rather than the old
        // array-of-promises form - hand the callback the same prismaMock so
        // its tx.* calls land on the same spies the tests assert against.
        prismaMock.$transaction.mockImplementation(
          async (transaction: (tx: typeof prismaMock) => Promise<unknown>) =>
            await transaction(prismaMock)
        )
      })

      it('should update video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'old-slug',
          variants: [
            {
              id: 'variantId',
              slug: 'old-slug/en',
              languageId: 'en',
              published: true
            }
          ]
        } as any)
        prismaMock.$queryRaw.mockResolvedValue([{ id: 'variantId' }])
        prismaMock.video.findMany.mockResolvedValue([{ id: 'id' }] as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          label: VideoLabel.episode,
          primaryLanguageId: 'primaryLanguageId',
          published: true,
          slug: 'slug',
          noIndex: true,
          childIds: [],
          availableLanguages: [],
          originId: null
        } as unknown as Video)
        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.episode,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: []
            }
          }
        })
        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: expect.objectContaining({
            published: true,
            publishedAt: true,
            slug: true,
            variants: expect.anything()
          })
        })
        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'old-slug', videoId: 'id' }
        })
        // VideoVariant.slug (`<video-slug>/<language-slug>`) must be resynced
        // to the new video slug, otherwise the variant keeps resolving under
        // the stale prefix instead of the renamed one.
        expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
          expect.anything(),
          'slug',
          'old-slug',
          'slug',
          'old-slug',
          expect.any(Date),
          'id',
          'old-slug/'
        )
        // VideoVariant.share is `<watch base URL><variant slug>`; it must be
        // rewritten in the same statement or variants keep handing out the
        // old-slug URL as their canonical share link.
        const renameSql = (
          prismaMock.$queryRaw.mock.calls[0][0] as TemplateStringsArray
        ).join('?')
        expect(renameSql).toContain('"share" = CASE')
        expect(renameSql).toContain(
          `WHEN right("share", char_length("slug") + 1) = '/' || "slug"`
        )
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            label: 'episode',
            primaryLanguageId: 'primaryLanguageId',
            published: true,
            publishedAt: expect.any(Date),
            slug: 'slug',
            noIndex: true,
            childIds: [],
            children: {
              set: []
            }
          }
        })
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })

        // label/childIds changed and published flipped false -> true: full
        // variant re-index plus the published-flag batch update. The renamed
        // variant is also flagged dirty so its embedded slug stays correct
        // even when a later change narrows syncAllVariants back to false.
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'id',
          {
            syncVideoRecord: true,
            syncAllVariants: true,
            syncPublishedFlag: true,
            dirtyVariantIds: ['variantId'],
            deletedVariantIds: []
          },
          expect.anything()
        )
        expect(mockedFindContainerParentIds).toHaveBeenCalledWith('id')
      })

      it('should reject a non-public-style slug', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'old-slug',
          variants: []
        } as any)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'Nua_Know_God'
            }
          }
        })

        expect(prismaMock.video.update).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(
          'errors' in result ? result.errors?.[0]?.message : undefined
        ).toBe(
          'Slug must be lowercase, with words separated by hyphens (e.g. "jesus-walks-on-water")'
        )
      })

      it('should allow updating other fields when the existing slug is non-public-style but unchanged', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'Nua_Know_God',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id'
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'Nua_Know_God'
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'id' },
            data: expect.objectContaining({
              slug: 'Nua_Know_God'
            })
          })
        )
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })
      })

      it('should enable restrictTranslations', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          restrictTranslations: true
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              restrictTranslations: true
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'id' },
            data: expect.objectContaining({
              restrictTranslations: true
            })
          })
        )
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })
      })

      it('should keep restrictTranslations enabled once set', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: true,
          publishedAt: null,
          slug: 'slug',
          restrictTranslations: true,
          variants: []
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              restrictTranslations: false
            }
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: {
            published: true,
            publishedAt: true,
            slug: true,
            restrictTranslations: true,
            gospelStartSeconds: true,
            gospelEndSeconds: true,
            variants: {
              where: { published: true },
              select: { languageId: true }
            }
          }
        })
        expect(prismaMock.video.update).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(
          'errors' in result ? result.errors?.[0]?.message : undefined
        ).toBe('Translation restriction cannot be disabled once enabled')
      })

      it('should not write restrictTranslations false after a stale false read', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: true,
          publishedAt: null,
          slug: 'slug',
          restrictTranslations: false,
          variants: []
        } as unknown as Video)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          restrictTranslations: true
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              restrictTranslations: false
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'id', restrictTranslations: false },
            data: expect.not.objectContaining({
              restrictTranslations: false
            })
          })
        )
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })
      })

      it('should not update after restrictTranslations is enabled by a concurrent request', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          label: VideoLabel.episode,
          childIds: [],
          published: true,
          publishedAt: null,
          slug: 'slug',
          restrictTranslations: false,
          variants: []
        } as unknown as Video)
        prismaMock.video.findMany.mockResolvedValue([])
        prismaMock.video.update.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('No Video found', {
            code: 'P2025',
            clientVersion: 'test'
          })
        )

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.episode,
              restrictTranslations: false
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'id', restrictTranslations: false },
            data: expect.objectContaining({
              label: 'episode'
            })
          })
        )
        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.not.objectContaining({
              restrictTranslations: false
            })
          })
        )
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(
          'errors' in result ? result.errors?.[0]?.message : undefined
        ).toBe('Translation restriction cannot be disabled once enabled')
      })

      it('should update video with child relations when childIds are provided', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        mockExistingVideoIds([
          { id: 'child1' },
          { id: 'child2' },
          { id: 'parent-id' }
        ])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child1', 'child2'],
          children: [{ id: 'child1' }, { id: 'child2' }]
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child1', 'child2']
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'parent-id' },
          include: { children: true },
          data: {
            childIds: ['child1', 'child2'],
            children: {
              set: [{ id: 'child1' }, { id: 'child2' }]
            }
          }
        })
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })

        expect(bumpVideoAndAncestorsUpdatedAt).toHaveBeenCalledWith([
          expect.any(String)
        ])
      })

      it('stores only child IDs that resolve to an existing video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        mockExistingVideoIds([{ id: 'child1' }, { id: 'parent-id' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child1'],
          children: [{ id: 'child1' }]
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child1', 'missing-child']
            }
          }
        })

        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'parent-id' },
          include: { children: true },
          data: {
            childIds: ['child1'],
            children: {
              set: [{ id: 'child1' }]
            }
          }
        })
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })
      })

      it('should continue even if a reconciliation request for an affected child fails (Bug D)', async () => {
        mockedRequestVideoVariantReconciliation.mockRejectedValueOnce(
          new Error('Reconciliation request failed')
        )

        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        // existingParent lookup for the childIds diff
        prismaMock.video.findUnique.mockResolvedValue({
          childIds: ['child1', 'child2']
        } as any)
        mockExistingVideoIds([
          { id: 'child1' },
          { id: 'child2' },
          { id: 'parent-id' }
        ])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child2'],
          children: [{ id: 'child2' }]
        } as unknown as Video)
        // One affected child still has a published Variant, so the
        // affectedChildIds reconciliation loop actually reaches
        // requestVideoVariantReconciliation.
        prismaMock.videoVariant.findMany.mockResolvedValue([
          {
            id: 'variant-1',
            videoId: 'child1',
            languageId: 'en',
            edition: 'base'
          }
        ] as any)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child2']
            }
          }
        })

        // The mutation still succeeds — a reconciliation-request failure for
        // one affected child must not fail the whole GraphQL mutation.
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })
        expect(mockedRequestVideoVariantReconciliation).toHaveBeenCalledWith(
          expect.objectContaining({
            videoVariantId: 'variant-1',
            reason: 'video-relationship-change'
          })
        )
      })

      it('recomputes and cascades availableLanguages when childIds changes and the value actually changes', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        mockExistingVideoIds([{ id: 'child1' }, { id: 'parent-id' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child1'],
          children: [{ id: 'child1' }]
        } as unknown as Video)
        // The removed child ('child2') uniquely provided 'lang-1' — the
        // recomputed value no longer includes it.
        mockedUpdateVideoAvailableLanguages.mockResolvedValueOnce({
          before: ['lang-1'],
          after: []
        })

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child1']
            }
          }
        })

        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })
        expect(mockedUpdateVideoAvailableLanguages).toHaveBeenCalledWith(
          'parent-id',
          { skipCache: true, skipAlgolia: true }
        )
        // The recompute changed this container's value, so the cascade
        // continues upward to this container's own parents/root.
        expect(mockedUpdateParentCollectionLanguages).toHaveBeenCalledWith(
          'parent-id'
        )
      })

      it('reports failure when the recompute after a childIds change fails, since the stored value is then stale', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        mockExistingVideoIds([{ id: 'child1' }, { id: 'parent-id' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child1'],
          children: [{ id: 'child1' }]
        } as unknown as Video)
        mockedUpdateVideoAvailableLanguages.mockRejectedValueOnce(
          new Error('recompute failed')
        )

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: { input: { id: 'parent-id', childIds: ['child1'] } }
        })

        expect(result).toHaveProperty('errors')
        expect(mockedUpdateParentCollectionLanguages).not.toHaveBeenCalled()
        // The update itself committed, so the rest of the mutation (Algolia
        // sync) still ran instead of being skipped by the language failure.
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalled()
      })

      it('does not cascade when childIds changes but the recomputed value is unchanged', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        mockExistingVideoIds([{ id: 'child1' }, { id: 'parent-id' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series,
          childIds: ['child1'],
          children: [{ id: 'child1' }]
        } as unknown as Video)
        // The removed child was redundant — the remaining child still
        // provides the same language, so the recompute doesn't change
        // anything.
        mockedUpdateVideoAvailableLanguages.mockResolvedValueOnce({
          before: ['lang-1'],
          after: ['lang-1']
        })

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child1']
            }
          }
        })

        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })
        expect(mockedUpdateParentCollectionLanguages).not.toHaveBeenCalled()
      })

      it('does not recompute availableLanguages when childIds is not part of the update', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.series
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              label: VideoLabel.series
            }
          }
        })

        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'parent-id'
        })
        expect(mockedUpdateVideoAvailableLanguages).not.toHaveBeenCalled()
        expect(mockedUpdateParentCollectionLanguages).not.toHaveBeenCalled()
      })

      it('should only reconcile children that were added or removed', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          childIds: ['kept', 'removed']
        } as any)
        mockExistingVideoIds([
          { id: 'kept' },
          { id: 'removed' },
          { id: 'added' },
          { id: 'parent-id' }
        ])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.collection,
          childIds: ['added', 'kept'],
          children: [{ id: 'added' }, { id: 'kept' }]
        } as unknown as Video)
        prismaMock.videoVariant.findMany.mockResolvedValue([])

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['added', 'kept']
            }
          }
        })

        expect(prismaMock.videoVariant.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              videoId: { in: ['removed', 'added'] },
              published: true
            }
          })
        )
      })

      it('should not reconcile any child when childIds are only reordered', async () => {
        mockedRequestVideoVariantReconciliation.mockClear()
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          childIds: ['child1', 'child2']
        } as any)
        mockExistingVideoIds([
          { id: 'child1' },
          { id: 'child2' },
          { id: 'parent-id' }
        ])
        prismaMock.video.update.mockResolvedValue({
          id: 'parent-id',
          label: VideoLabel.collection,
          childIds: ['child2', 'child1'],
          children: [{ id: 'child2' }, { id: 'child1' }]
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'parent-id',
              childIds: ['child2', 'child1']
            }
          }
        })

        expect(prismaMock.videoVariant.findMany).not.toHaveBeenCalled()
        expect(mockedRequestVideoVariantReconciliation).not.toHaveBeenCalled()

        expect(bumpVideoAndAncestorsUpdatedAt).not.toHaveBeenCalled()
      })

      it('should set publishedAt when updating from unpublished to published', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'existing-slug',
          variants: [{ languageId: 'en' }]
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          published: true,
          publishedAt: new Date()
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              published: true
            }
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: expect.objectContaining({
            published: true,
            publishedAt: true,
            slug: true,
            variants: expect.anything()
          })
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            published: true,
            publishedAt: expect.any(Date)
          }
        })
      })

      it('should NOT overwrite existing publishedAt when updating to published', async () => {
        const existingPublishedAt = new Date('2023-01-01')
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: existingPublishedAt,
          slug: 'existing-slug',
          variants: [{ languageId: 'en' }]
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          published: true,
          publishedAt: existingPublishedAt
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              published: true
            }
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: expect.objectContaining({
            published: true,
            publishedAt: true,
            slug: true,
            variants: expect.anything()
          })
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            published: true,
            publishedAt: undefined
          }
        })
      })

      it('should not set publishedAt when published is not being updated', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          label: VideoLabel.episode
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.episode
            }
          }
        })

        // Should not check for publishedAt when published is not being updated
        expect(prismaMock.video.findUnique).not.toHaveBeenCalledWith({
          where: { id: 'id' },
          select: { publishedAt: true }
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            label: 'episode',
            publishedAt: undefined
          }
        })
      })

      it('should fail if not publisher', async () => {
        const result = await client({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: VideoLabel.segment,
              primaryLanguageId: 'primaryLanguageId',
              published: true,
              slug: 'slug',
              noIndex: true,
              childIds: []
            }
          }
        })
        expect(result).toHaveProperty('data', null)
      })

      it('should allow slug update when publishedAt is null', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'new-slug'
        } as unknown as Video)

        prismaMock.$queryRaw.mockResolvedValue([])
        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: expect.objectContaining({
            published: true,
            publishedAt: true,
            slug: true,
            variants: expect.anything()
          })
        })
        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'old-slug', videoId: 'id' }
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            slug: 'new-slug',
            publishedAt: undefined
          }
        })
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })
      })

      it('should keep the old slug as an alias when a published video slug changes', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'new-slug'
        } as unknown as Video)

        prismaMock.$queryRaw.mockResolvedValue([])
        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'old-slug', videoId: 'id' }
        })
        expect(prismaMock.videoSlug.deleteMany).toHaveBeenCalledWith({
          where: { value: 'new-slug', videoId: 'id' }
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ slug: 'new-slug' })
          })
        )
        // Guards against reintroducing the double-write bug where the same
        // update promise was passed into $transaction and then awaited again.
        expect(prismaMock.video.update).toHaveBeenCalledTimes(1)
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
        expect(result).toHaveProperty('data.videoUpdate', { id: 'id' })
      })

      it('should flag renamed variants dirty for Algolia even when no other variant-embedded field changed', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: [
            {
              id: 'variantId',
              slug: 'old-slug/en',
              languageId: 'en',
              published: true
            }
          ]
        } as any)
        prismaMock.$queryRaw.mockResolvedValue([{ id: 'variantId' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'new-slug'
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        // A bare slug rename doesn't flip label/childIds/restrictViewPlatforms,
        // so syncAllVariants stays false - the renamed variant's Algolia record
        // (which embeds its own slug) must be flagged dirty explicitly, or it
        // keeps pointing at the stale slug indefinitely.
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'id',
          {
            syncVideoRecord: true,
            syncAllVariants: false,
            syncPublishedFlag: false,
            dirtyVariantIds: ['variantId'],
            deletedVariantIds: []
          },
          expect.anything()
        )
      })

      it('should pass the previous slug to videoCacheReset so the old cached URL is revalidated too', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.videoVariant.findMany.mockResolvedValue([])
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'new-slug'
        } as unknown as Video)

        prismaMock.$queryRaw.mockResolvedValue([])
        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        // The old slug's rendering-app cache entry is only known here, right
        // after the rename transaction - videoCacheReset re-reads the fresh
        // (new) slug on its own, so without this it would have no way to
        // revalidate the stale page still cached at the previous URL.
        expect(mockedVideoCacheReset).toHaveBeenCalledWith('id', 'old-slug')
      })

      it('should pass undefined as the previous slug to videoCacheReset when the slug did not change', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'old-slug'
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              label: 'behindTheScenes'
            }
          }
        })

        expect(mockedVideoCacheReset).toHaveBeenCalledWith('id', undefined)
      })

      it('should derive the previous slug and renamed variants from the lock-held re-read, not the pre-lock snapshot', async () => {
        // Simulates a second rename of the same video waking up after a
        // first one has already committed: the pre-lock `currentVideo` read
        // (first call) still sees the old DB state, but the re-read taken
        // after lockVideo serializes behind the first transaction (second
        // call) sees what it actually committed. If the code fell back to
        // the pre-lock snapshot for `previousSlug` or the variant list, it
        // would record an alias the first transaction already created (a
        // unique-constraint failure) and slice variant slugs against the
        // wrong prefix.
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique
          .mockResolvedValueOnce({
            published: false,
            publishedAt: new Date('2023-01-01'),
            slug: 'old-slug',
            variants: [
              {
                id: 'variantId',
                slug: 'old-slug/en',
                languageId: 'en',
                published: true
              }
            ]
          } as any)
          .mockResolvedValueOnce({
            slug: 'already-renamed'
          } as any)
        // The lock-held variants read is now its own query, after the slug
        // locks, rather than part of the second `video.findUnique` call.
        prismaMock.$queryRaw.mockResolvedValue([{ id: 'variantId' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'new-slug'
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'already-renamed', videoId: 'id' }
        })
        expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
          expect.anything(),
          'new-slug',
          'already-renamed',
          'new-slug',
          'already-renamed',
          expect.any(Date),
          'id',
          'already-renamed/'
        )
      })

      it('should take the lock-protected rename path even when the pre-lock snapshot matches the requested slug', async () => {
        // Simulates the race from the PR #9978 review thread: this call's
        // own `input.slug` happens to equal the pre-lock snapshot's slug
        // (e.g. a stale client retry), but a concurrent rename has already
        // moved the video on to a different slug and aliased this one by
        // the time the lock is acquired. The branch decision must not
        // trust that stale, pre-lock snapshot - it has to take the
        // lock-protected path regardless and let the fresh, lock-held
        // re-read decide what actually changed. If it instead fell
        // through to a bare `prisma.video.update`, none of the assertions
        // below (transaction, alias bookkeeping, variant resync) would
        // have happened at all.
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique
          .mockResolvedValueOnce({
            published: false,
            publishedAt: new Date('2023-01-01'),
            slug: 'old-slug',
            variants: []
          } as any)
          .mockResolvedValueOnce({
            slug: 'newer-slug'
          } as any)
        prismaMock.$queryRaw.mockResolvedValue([{ id: 'variantId' }])
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'old-slug'
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'old-slug'
            }
          }
        })

        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'newer-slug', videoId: 'id' }
        })
        expect(prismaMock.videoSlug.deleteMany).toHaveBeenCalledWith({
          where: { value: 'old-slug', videoId: 'id' }
        })
        expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
          expect.anything(),
          'old-slug',
          'newer-slug',
          'old-slug',
          'newer-slug',
          expect.any(Date),
          'id',
          'newer-slug/'
        )
      })

      it('should map a concurrent slug collision to NotUniqueError instead of a raw 500', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        // Simulates another request winning the race between the
        // assertSlugNotAliasOfOtherVideo pre-check and this transaction's
        // VideoSlug insert, so the unique constraint fires inside $transaction.
        prismaMock.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
            code: 'P2002',
            clientVersion: 'test',
            meta: { target: ['value'] }
          })
        )

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should map a variant slug collision from the bulk rename to NotUniqueError', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        // Simulates another request winning the race between the
        // assertSlugNotAliasOfOtherVideo pre-check and this transaction's
        // VideoSlug insert, so the unique constraint fires inside $transaction.
        prismaMock.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('Raw query failed', {
            code: 'P2010',
            clientVersion: 'test',
            meta: { driverAdapterError: { cause: { originalCode: '23505' } } }
          })
        )

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should catch a slug claimed by another video between the pre-check and the write', async () => {
        // The pre-check and the write are not atomic by themselves: a
        // concurrent create/rename of a *different* video can insert a
        // VideoSlug alias for this exact value in between. Simulate that by
        // having the unlocked pre-check see no alias, then the locked
        // recheck (run after acquiring the slug's advisory lock, just
        // before the write) see one that landed in the meantime.
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.videoSlug.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'aliasId',
            value: 'new-slug',
            videoId: 'other',
            createdAt: new Date()
          })

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(prismaMock.videoSlug.findUnique).toHaveBeenCalledTimes(2)
        expect(prismaMock.video.update).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should map an unrelated unique constraint violation to a generic NotUniqueError, not a slug error', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
            code: 'P2002',
            clientVersion: 'test',
            meta: { target: ['id'] }
          })
        )

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'new-slug'
            }
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video with this information already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input'] })]
            })
          })
        ])
      })

      it('should delete the alias and record the replaced slug when renaming back', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.videoSlug.findUnique.mockResolvedValue({
          id: 'aliasId',
          value: 'old-slug',
          videoId: 'id',
          createdAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: true,
          publishedAt: new Date('2023-01-01'),
          slug: 'new-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'old-slug'
        } as unknown as Video)

        prismaMock.$queryRaw.mockResolvedValue([])
        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'old-slug'
            }
          }
        })

        expect(prismaMock.videoSlug.create).toHaveBeenCalledWith({
          data: { value: 'new-slug', videoId: 'id' }
        })
        expect(prismaMock.videoSlug.deleteMany).toHaveBeenCalledWith({
          where: { value: 'old-slug', videoId: 'id' }
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ slug: 'old-slug' })
          })
        )
        expect(result).toHaveProperty('data.videoUpdate', { id: 'id' })
      })

      it('should reject a slug that is an alias of a different video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.videoSlug.findUnique.mockResolvedValue({
          id: 'aliasId',
          value: 'taken-slug',
          videoId: 'other',
          createdAt: new Date()
        })

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'taken-slug'
            }
          }
        })

        expect(prismaMock.video.update).not.toHaveBeenCalled()
        expect(prismaMock.$transaction).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors', [
          expect.objectContaining({
            message: 'Video slug already exists',
            extensions: expect.objectContaining({
              code: 'NOT_UNIQUE_ERROR',
              location: [expect.objectContaining({ path: ['input', 'slug'] })]
            })
          })
        ])
      })

      it('should not record an alias when the slug is unchanged or absent', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: true,
          publishedAt: new Date('2023-01-01'),
          slug: 'same-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'same-slug'
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: { input: { id: 'id', slug: 'same-slug' } }
        })
        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: { input: { id: 'id', noIndex: true } }
        })

        expect(prismaMock.video.update).toHaveBeenCalledTimes(2)
        expect(prismaMock.videoSlug.create).not.toHaveBeenCalled()
        // The first call still takes the lock-protected rename path (it
        // can't know the slug is unchanged until the fresh, lock-held read
        // below); the second call has no slug input at all, so it skips
        // the transaction entirely.
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
      })

      it('should allow slug update with same value when publishedAt is not null', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: new Date('2023-01-01'),
          slug: 'same-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'same-slug'
        } as unknown as Video)

        const result = await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              slug: 'same-slug'
            }
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'id' },
          select: expect.objectContaining({
            published: true,
            publishedAt: true,
            slug: true,
            variants: expect.anything()
          })
        })
        expect(prismaMock.video.update).toHaveBeenCalledWith({
          where: { id: 'id' },
          include: { children: true },
          data: {
            slug: 'same-slug',
            publishedAt: undefined
          }
        })
        expect(result).toHaveProperty('data.videoUpdate', {
          id: 'id'
        })
      })

      it('should request a video-only Algolia scope for fields not embedded in variant records', async () => {
        mockedFindContainerParentIds.mockClear()
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: true,
          publishedAt: new Date(),
          slug: 'old-slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'id',
          slug: 'old-slug',
          noIndex: true
        } as unknown as Video)

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'id',
              noIndex: true
            }
          }
        })

        // noIndex isn't embedded in any variant's Algolia record and
        // published wasn't touched, so this should stay video-only
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'id',
          {
            syncVideoRecord: true,
            syncAllVariants: false,
            syncPublishedFlag: false,
            dirtyVariantIds: [],
            deletedVariantIds: []
          },
          expect.anything()
        )
        expect(mockedFindContainerParentIds).not.toHaveBeenCalled()
      })

      it("should re-sync parent collections when a child video's published status changes", async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          published: false,
          publishedAt: null,
          slug: 'slug',
          variants: []
        } as any)
        prismaMock.video.update.mockResolvedValue({
          id: 'child-id',
          published: true
        } as unknown as Video)
        mockedFindContainerParentIds.mockResolvedValueOnce(['parent-id'])

        await authClient({
          document: VIDEO_UPDATE_MUTATION,
          variables: {
            input: {
              id: 'child-id',
              published: true
            }
          }
        })

        expect(mockedFindContainerParentIds).toHaveBeenCalledWith('child-id')
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'parent-id',
          {
            syncVideoRecord: true,
            syncAllVariants: false,
            syncPublishedFlag: false,
            dirtyVariantIds: [],
            deletedVariantIds: []
          },
          expect.anything()
        )

        expect(bumpVideoAndAncestorsUpdatedAt).toHaveBeenCalledWith([
          expect.any(String)
        ])
      })
    })

    describe('video label validation', () => {
      const publisherRole = {
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      }

      const CREATE_MUTATION = graphql(`
        mutation CreateVideoForLabel($input: VideoCreateInput!) {
          videoCreate(input: $input) {
            id
          }
        }
      `)
      const UPDATE_MUTATION = graphql(`
        mutation UpdateVideoForLabel($input: VideoUpdateInput!) {
          videoUpdate(input: $input) {
            id
          }
        }
      `)

      const createInput = {
        id: 'id',
        label: VideoLabel.series,
        primaryLanguageId: '529',
        published: false,
        slug: 'slug',
        noIndex: false,
        childIds: ['child'],
        originId: 'originId'
      }

      // Existing video as stored. `playable` stands for the single
      // playable variant the validation query selects (hls, dash, share or mux).
      function mockStoredVideo({
        label,
        childIds,
        playable
      }: {
        label: VideoLabel
        childIds: string[]
        playable: boolean
      }): void {
        prismaMock.video.findUnique.mockResolvedValue({
          label,
          childIds,
          published: false,
          publishedAt: null,
          slug: 'slug',
          variants: playable ? [{ id: 'playable', languageId: '529' }] : []
        } as any)
      }

      // Routes video.findMany by query shape: every video id (existing
      // child filter), labels of the requested ids, or parents of a video.
      function mockRelatedVideos({
        labelsById = {},
        parents = []
      }: {
        labelsById?: Record<string, VideoLabel>
        parents?: Array<{ id: string; label: VideoLabel }>
      }): void {
        prismaMock.video.findMany.mockImplementation(((args: any) => {
          if (args?.where?.childIds != null) return Promise.resolve(parents)
          if (args?.where?.id?.in != null)
            return Promise.resolve(
              (args.where.id.in as string[]).map((id) => ({
                id,
                label: labelsById[id]
              }))
            )
          return Promise.resolve([
            { id: 'id' },
            ...Object.keys(labelsById).map((id) => ({ id }))
          ])
        }) as any)
      }

      beforeEach(() => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue(
          publisherRole as any
        )
        prismaMock.video.update.mockResolvedValue({ id: 'id' } as any)
        prismaMock.video.create.mockResolvedValue({ id: 'id' } as any)
      })

      describe('videoUpdate', () => {
        it('rejects relabelling a childless video with playable variants as series', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: true
          })
          mockRelatedVideos({})

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.series } }
          })

          expect(result).toHaveProperty('errors.0.message')
          expect((result as any).errors[0].message).toContain(
            'cannot be labelled Series with no children'
          )
          expect((result as any).errors[0].extensions.code).toBe(
            'BAD_USER_INPUT'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('does not count empty-string placeholder variants as playable', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: ['child'],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.episode } })

          await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: [] } }
          })

          const playableWhere = {
            OR: [
              { AND: [{ hls: { not: null } }, { hls: { not: '' } }] },
              { AND: [{ dash: { not: null } }, { dash: { not: '' } }] },
              { AND: [{ share: { not: null } }, { share: { not: '' } }] },
              { muxVideoId: { not: null } }
            ]
          }
          expect(prismaMock.video.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({
              select: expect.objectContaining({
                variants: expect.objectContaining({ where: playableWhere })
              })
            })
          )
        })

        it('rejects relabelling as collection the same way', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: true
          })
          mockRelatedVideos({})

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.collection } }
          })

          expect((result as any).errors[0].message).toContain(
            'cannot be labelled Collection with no children'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('allows series with no children when no variant is playable', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({})

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.series } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
          expect(prismaMock.video.update).toHaveBeenCalled()
        })

        it('allows series with playable variants when it has children', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: ['child'],
            playable: true
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.episode } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.series } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('rejects removing the last child from a series with playable variants', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: ['child'],
            playable: true
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.episode } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: [] } }
          })

          expect((result as any).errors[0].message).toContain(
            'cannot be labelled Series with no children'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('does not block an unrelated save of an already mislabelled video', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: [],
            playable: true
          })
          mockRelatedVideos({})

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: {
              input: { id: 'id', label: VideoLabel.series, noIndex: true }
            }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('rejects adding a child whose label is not allowed under the parent', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.featureFilm } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect((result as any).errors[0].message).toContain(
            '"child" is labelled Feature Film and cannot be a child of a video labelled Series'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('allows adding a child whose label is allowed under the parent', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.episode } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('allows adding a collection to a collection', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.collection } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it.each([
          ['Trailer/Preview', VideoLabel.trailer],
          ['Clip', VideoLabel.segment],
          ['Behind The Scenes', VideoLabel.behindTheScenes]
        ])('allows adding a %s to a collection', async (_name, label) => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: label } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('rejects adding a video as its own child', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({})

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['id'] } }
          })

          expect((result as any).errors[0].message).toContain(
            'cannot be a child of itself'
          )
          expect((result as any).errors[0].extensions.code).toBe(
            'BAD_USER_INPUT'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('rejects adding a parent of the video as its child', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({
            labelsById: { child: VideoLabel.collection },
            parents: [{ id: 'child', label: VideoLabel.collection }]
          })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect((result as any).errors[0].message).toContain(
            'it already contains "id"'
          )
          expect((result as any).errors[0].extensions.code).toBe(
            'BAD_USER_INPUT'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('rejects adding a grandparent of the video as its child', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          const parentsById: Record<string, Array<{ id: string }>> = {
            id: [{ id: 'middle' }],
            middle: [{ id: 'child' }]
          }
          prismaMock.video.findMany.mockImplementation(((args: any) => {
            const hasSome: string[] | undefined = args?.where?.childIds?.hasSome
            if (hasSome != null)
              return Promise.resolve(
                hasSome.flatMap((id) => parentsById[id] ?? [])
              )
            if (args?.where?.id?.in != null)
              return Promise.resolve(
                (args.where.id.in as string[]).map((id) => ({
                  id,
                  label: VideoLabel.collection
                }))
              )
            return Promise.resolve([
              { id: 'id' },
              { id: 'middle' },
              { id: 'child' }
            ])
          }) as any)

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect((result as any).errors[0].message).toContain(
            'it already contains "id"'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('rejects adding an ancestor more than 25 levels above the video', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: [],
            playable: false
          })
          const chainIds = Array.from({ length: 30 }, (_, i) => `level${i}`)
          const parentsById: Record<string, Array<{ id: string }>> = {
            id: [{ id: chainIds[0] }],
            ...Object.fromEntries(
              chainIds
                .slice(0, -1)
                .map((id, i) => [id, [{ id: chainIds[i + 1] }]])
            ),
            [chainIds[chainIds.length - 1]]: [{ id: 'child' }]
          }
          prismaMock.video.findMany.mockImplementation(((args: any) => {
            const hasSome: string[] | undefined = args?.where?.childIds?.hasSome
            if (hasSome != null)
              return Promise.resolve(
                hasSome.flatMap((id) => parentsById[id] ?? [])
              )
            if (args?.where?.id?.in != null)
              return Promise.resolve(
                (args.where.id.in as string[]).map((id) => ({
                  id,
                  label: VideoLabel.collection
                }))
              )
            return Promise.resolve(
              ['id', ...chainIds, 'child'].map((id) => ({ id }))
            )
          }) as any)

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect((result as any).errors[0].message).toContain(
            'it already contains "id"'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('does not re-check children that were already attached', async () => {
          mockStoredVideo({
            label: VideoLabel.series,
            childIds: ['legacy'],
            playable: true
          })
          mockRelatedVideos({
            labelsById: {
              legacy: VideoLabel.featureFilm,
              child: VideoLabel.episode
            }
          })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['legacy', 'child'] } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('rejects retained children that are not allowed under the new label', async () => {
          mockStoredVideo({
            label: VideoLabel.collection,
            childIds: ['legacy'],
            playable: false
          })
          mockRelatedVideos({ labelsById: { legacy: VideoLabel.featureFilm } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.series } }
          })

          expect((result as any).errors[0].message).toContain(
            '"legacy" is labelled Feature Film and cannot be a child of a video labelled Series'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('rejects a label that is not allowed under the existing parent', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({
            parents: [{ id: 'parent', label: VideoLabel.series }]
          })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: {
              input: { id: 'id', label: VideoLabel.segment }
            }
          })

          expect((result as any).errors[0].message).toContain(
            '"id" is labelled Clip and cannot be a child of a video labelled Series'
          )
          expect(prismaMock.video.update).not.toHaveBeenCalled()
        })

        it('allows a label that is allowed under the existing parent', async () => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({
            parents: [{ id: 'parent', label: VideoLabel.series }]
          })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label: VideoLabel.trailer } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it.each([
          VideoLabel.segment,
          VideoLabel.trailer,
          VideoLabel.behindTheScenes
        ])('allows relabelling a collection child as %s', async (label) => {
          mockStoredVideo({
            label: VideoLabel.episode,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({
            parents: [{ id: 'parent', label: VideoLabel.collection }]
          })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', label } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })

        it('does not restrict children of labels the create form leaves open', async () => {
          mockStoredVideo({
            label: VideoLabel.shortFilm,
            childIds: [],
            playable: false
          })
          mockRelatedVideos({ labelsById: { child: VideoLabel.collection } })

          const result = await authClient({
            document: UPDATE_MUTATION,
            variables: { input: { id: 'id', childIds: ['child'] } }
          })

          expect(result).toHaveProperty('data.videoUpdate.id', 'id')
        })
      })

      describe('videoCreate', () => {
        it('rejects children whose labels are not allowed under the new label', async () => {
          mockRelatedVideos({ labelsById: { child: VideoLabel.featureFilm } })

          const result = await authClient({
            document: CREATE_MUTATION,
            variables: { input: createInput }
          })

          expect((result as any).errors[0].message).toContain(
            '"child" is labelled Feature Film and cannot be a child of a video labelled Series'
          )
          expect((result as any).errors[0].extensions.code).toBe(
            'BAD_USER_INPUT'
          )
          expect(prismaMock.video.create).not.toHaveBeenCalled()
        })

        it('creates a video whose children have allowed labels', async () => {
          mockRelatedVideos({ labelsById: { child: VideoLabel.episode } })
          prismaMock.$transaction.mockImplementation(
            async (callback: any) => await callback(prismaMock)
          )

          const result = await authClient({
            document: CREATE_MUTATION,
            variables: { input: createInput }
          })

          expect(result).toHaveProperty('data.videoCreate.id', 'id')
        })
      })
    })

    describe('videoDelete', () => {
      const VIDEO_DELETE_MUTATION = graphql(`
        mutation VideoDelete($id: ID!) {
          videoDelete(id: $id) {
            id
          }
        }
      `)

      it('should delete video that has never been published', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId',
          published: false,
          publishedAt: null,
          variants: [
            {
              id: 'variantId1',
              muxVideoId: 'muxVideoId1',
              muxVideo: { assetId: 'assetId1' }
            }
          ],
          cloudflareAssets: [{ key: 'asset1.mp4' }, { key: 'asset2.jpg' }],
          bibleCitation: [{ id: 'citation1' }]
        } as any)
        prismaMock.video.delete.mockResolvedValue({
          id: 'videoId'
        } as any)

        const result = await authClient({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'videoId'
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'videoId' }
          })
        )
        expect(prismaMock.video.delete).toHaveBeenCalledWith({
          where: { id: 'videoId' }
        })
        expect(result).toHaveProperty('data.videoDelete', {
          id: 'videoId'
        })
        // the cascaded-away variants must be removed from the variants index too
        expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
          'videoId',
          expect.objectContaining({
            syncVideoRecord: true,
            deletedVariantIds: ['variantId1']
          }),
          expect.anything()
        )
      })

      it('should fail to delete video that has been published', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId',
          published: true,
          publishedAt: new Date('2023-01-01'),
          variants: [],
          cloudflareAssets: [],
          bibleCitation: []
        } as any)

        const result = await authClient({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'videoId'
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(prismaMock.video.delete).not.toHaveBeenCalled()
      })

      it('should fail to delete unpublished video that was previously published', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId',
          published: false,
          publishedAt: new Date('2023-01-01'), // Has been published before
          variants: [],
          cloudflareAssets: [],
          bibleCitation: []
        } as any)

        const result = await authClient({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'videoId'
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(prismaMock.video.delete).not.toHaveBeenCalled()
      })

      it('should fail to delete non-existent video', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue(null)

        const result = await authClient({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'nonExistentId'
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
        expect(prismaMock.video.delete).not.toHaveBeenCalled()
      })

      it('should fail if not publisher', async () => {
        const result = await client({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'videoId'
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(prismaMock.video.delete).not.toHaveBeenCalled()
      })

      it('should delete video with no related assets', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId',
          published: false,
          publishedAt: null,
          variants: [],
          cloudflareAssets: [],
          bibleCitation: []
        } as any)
        prismaMock.video.delete.mockResolvedValue({
          id: 'videoId'
        } as any)

        const result = await authClient({
          document: VIDEO_DELETE_MUTATION,
          variables: {
            id: 'videoId'
          }
        })

        expect(prismaMock.video.delete).toHaveBeenCalledWith({
          where: { id: 'videoId' }
        })
        expect(result).toHaveProperty('data.videoDelete', {
          id: 'videoId'
        })
      })
    })

    describe('fixVideoLanguages', () => {
      const FIX_VIDEO_LANGUAGES_MUTATION = graphql(`
        mutation FixVideoLanguages($videoId: ID!) {
          fixVideoLanguages(videoId: $videoId)
        }
      `)

      const mockUpdateVideoAvailableLanguages =
        updateVideoAvailableLanguages as MockedFunction<
          typeof updateVideoAvailableLanguages
        >

      beforeEach(() => {
        mockUpdateVideoAvailableLanguages.mockClear()
        mockedUpdateParentCollectionLanguages.mockClear()
        mockedUpdateParentCollectionLanguages.mockResolvedValue(undefined)
      })

      it('should fix video languages successfully and cascade to ancestors', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId'
        } as any)
        mockUpdateVideoAvailableLanguages.mockResolvedValue({
          before: [],
          after: []
        })

        const result = await authClient({
          document: FIX_VIDEO_LANGUAGES_MUTATION,
          variables: {
            videoId: 'videoId'
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'videoId' },
          select: { id: true }
        })
        expect(mockUpdateVideoAvailableLanguages).toHaveBeenCalledWith(
          'videoId'
        )
        // The recompute must cascade past the immediate parent, so a leaf's
        // language change reaches its grandparent too, not just the fixed
        // video's own value.
        expect(mockedUpdateParentCollectionLanguages).toHaveBeenCalledWith(
          'videoId'
        )
        expect(
          mockUpdateVideoAvailableLanguages.mock.invocationCallOrder[0]
        ).toBeLessThan(
          mockedUpdateParentCollectionLanguages.mock.invocationCallOrder[0]
        )
        expect(result).toHaveProperty('data.fixVideoLanguages', true)
      })

      it('reports failure instead of success when the cascade to ancestors fails', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue({
          id: 'videoId'
        } as any)
        mockUpdateVideoAvailableLanguages.mockResolvedValue({
          before: [],
          after: []
        })
        mockedUpdateParentCollectionLanguages.mockRejectedValueOnce(
          new AggregateError([new Error('write failed')], 'cascade failed')
        )

        const result = await authClient({
          document: FIX_VIDEO_LANGUAGES_MUTATION,
          variables: { videoId: 'videoId' }
        })

        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
      })

      it('should fail if video not found', async () => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue({
          id: 'userId',
          userId: 'userId',
          roles: ['publisher'],
          createdAt: new Date(),
          updatedAt: new Date()
        })
        prismaMock.video.findUnique.mockResolvedValue(null)

        const result = await authClient({
          document: FIX_VIDEO_LANGUAGES_MUTATION,
          variables: {
            videoId: 'nonExistentId'
          }
        })

        expect(prismaMock.video.findUnique).toHaveBeenCalledWith({
          where: { id: 'nonExistentId' },
          select: { id: true }
        })
        expect(mockUpdateVideoAvailableLanguages).not.toHaveBeenCalled()
        expect(mockedUpdateParentCollectionLanguages).not.toHaveBeenCalled()
        expect(result).toHaveProperty('data', null)
        expect(result).toHaveProperty('errors')
      })

      it('should fail if not publisher', async () => {
        const result = await client({
          document: FIX_VIDEO_LANGUAGES_MUTATION,
          variables: {
            videoId: 'videoId'
          }
        })

        expect(result).toHaveProperty('data', null)
        expect(mockUpdateVideoAvailableLanguages).not.toHaveBeenCalled()
        expect(mockedUpdateParentCollectionLanguages).not.toHaveBeenCalled()
      })
    })

    describe('parent variant management on video update', () => {
      it('should document expected behavior when video published status changes', () => {
        // This test documents the expected behavior when a video's published status changes
        // The actual functionality is tested through integration tests

        const expectedBehavior = {
          // When a video is published (published: false -> true)
          onPublish: [
            'Find all published variants for this video',
            'For each published variant, call handleParentVariantCreation',
            'Create empty parent variants for all parent videos',
            'Update parent videos availableLanguages arrays'
          ],

          // When a video is unpublished (published: true -> false)
          onUnpublish: [
            'Find all variants for this video',
            'For each variant, call handleParentVariantCleanup',
            'Remove parent variants if no other children have variants in same language',
            'Update parent videos availableLanguages arrays'
          ]
        }

        // Assert that the expected behavior is documented
        expect(expectedBehavior.onPublish).toHaveLength(4)
        expect(expectedBehavior.onUnpublish).toHaveLength(4)
      })
    })
  })

  describe('media validation', () => {
    const publisherRole = {
      id: 'userId',
      userId: 'userId',
      roles: ['publisher'] as ['publisher'],
      createdAt: new Date(),
      updatedAt: new Date()
    }

    const ADMIN_VIDEO_VALIDATION_QUERY = graphql(`
      query AdminVideoMediaValidation($id: ID!) {
        adminVideo(id: $id) {
          gospelPresentation
          gospelStartSeconds
          gospelEndSeconds
          opportunityToRespond
          opportunityToRespondEndSeconds
          biblicallyAccuratePortrayal
          personOfJesusDisplayed
          validationComments
        }
      }
    `)

    const VIDEO_VALIDATION_QUERY = graphql(`
      query VideoMediaValidation($id: ID!) {
        video(id: $id) {
          gospelPresentation
          gospelStartSeconds
          gospelEndSeconds
          opportunityToRespond
          opportunityToRespondEndSeconds
          biblicallyAccuratePortrayal
          personOfJesusDisplayed
          validationComments
        }
      }
    `)

    const VIDEO_VALIDATION_UPDATE_MUTATION = graphql(`
      mutation VideoMediaValidationUpdate($input: VideoUpdateInput!) {
        videoUpdate(input: $input) {
          id
          gospelPresentation
          gospelStartSeconds
          gospelEndSeconds
          opportunityToRespond
          opportunityToRespondEndSeconds
          biblicallyAccuratePortrayal
          personOfJesusDisplayed
          validationComments
        }
      }
    `)

    const validationValues = {
      gospelPresentation: true,
      gospelStartSeconds: 10,
      gospelEndSeconds: 90,
      opportunityToRespond: false,
      opportunityToRespondEndSeconds: 120,
      biblicallyAccuratePortrayal: true,
      personOfJesusDisplayed: false,
      validationComments: 'Reviewed'
    }

    const nullValidationFields = [
      'gospelPresentation',
      'gospelStartSeconds',
      'gospelEndSeconds',
      'opportunityToRespond',
      'opportunityToRespondEndSeconds',
      'biblicallyAccuratePortrayal',
      'personOfJesusDisplayed',
      'validationComments'
    ] as const

    function errorMessage(result: unknown): string | undefined {
      return (result as { errors?: { message?: string }[] }).errors?.[0].message
    }

    it('should return stored values to a publisher', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce({
        ...video,
        ...validationValues
      })

      const result = await authClient({
        document: ADMIN_VIDEO_VALIDATION_QUERY,
        variables: { id: 'videoId' }
      })

      expect(result).toHaveProperty('data.adminVideo', validationValues)
    })

    it('should write all fields', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.update.mockResolvedValue({
        id: 'id',
        ...validationValues
      } as unknown as Video)

      const result = await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: { input: { id: 'id', ...validationValues } }
      })

      expect(prismaMock.video.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining(validationValues)
        })
      )
      expect(result).toHaveProperty('data.videoUpdate', {
        id: 'id',
        ...validationValues
      })
    })

    it('should clear fields when null is sent', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.update.mockResolvedValue({
        id: 'id'
      } as unknown as Video)

      await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: {
          input: {
            id: 'id',
            gospelPresentation: null,
            validationComments: null
          }
        }
      })

      const data = prismaMock.video.update.mock.calls[0][0].data
      expect(data.gospelPresentation).toBeNull()
      expect(data.validationComments).toBeNull()
      expect(data.gospelStartSeconds).toBeUndefined()
    })

    it('should leave fields unchanged when omitted', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.update.mockResolvedValue({
        id: 'id'
      } as unknown as Video)

      await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: { input: { id: 'id', label: VideoLabel.episode } }
      })

      const data = prismaMock.video.update.mock.calls[0][0].data as Record<
        string,
        unknown
      >
      for (const field of nullValidationFields) {
        expect(data[field]).toBeUndefined()
      }
    })

    it('should deny reading to a non-publisher', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValueOnce({
        ...video,
        ...validationValues
      })

      const result = await client({
        document: VIDEO_VALIDATION_QUERY,
        variables: { id: 'videoId' }
      })

      expect(errorMessage(result)).toContain('Not authorized')
    })

    it('should deny writing to a non-publisher', async () => {
      const result = await client({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: { input: { id: 'id', gospelPresentation: true } }
      })

      expect(errorMessage(result)).toContain('Not authorized')
      expect(prismaMock.video.update).not.toHaveBeenCalled()
    })

    it.each([['gospelStartSeconds'], ['opportunityToRespondEndSeconds']])(
      'should reject negative %s',
      async (field) => {
        prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)

        const result = await authClient({
          document: VIDEO_VALIDATION_UPDATE_MUTATION,
          variables: { input: { id: 'id', [field]: -1 } }
        })

        expect(errorMessage(result)).toBe(
          'Media Validation timestamps must be zero or greater'
        )
        expect(prismaMock.video.update).not.toHaveBeenCalled()
      }
    )

    it('should reject an inverted gospel span sent together', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)

      const result = await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: {
          input: { id: 'id', gospelStartSeconds: 120, gospelEndSeconds: 60 }
        }
      })

      expect(errorMessage(result)).toBe(
        'Gospel end time must not be before gospel start time'
      )
      expect(prismaMock.video.update).not.toHaveBeenCalled()
    })

    it('should reject an end before the stored start', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.findUnique.mockResolvedValue({
        gospelStartSeconds: 120,
        gospelEndSeconds: null,
        variants: []
      } as unknown as Video)

      const result = await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: { input: { id: 'id', gospelEndSeconds: 60 } }
      })

      expect(errorMessage(result)).toBe(
        'Gospel end time must not be before gospel start time'
      )
      expect(prismaMock.video.update).not.toHaveBeenCalled()
    })

    it('should allow equal start and end', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue(publisherRole)
      prismaMock.video.update.mockResolvedValue({
        id: 'id',
        gospelStartSeconds: 60,
        gospelEndSeconds: 60
      } as unknown as Video)

      const result = await authClient({
        document: VIDEO_VALIDATION_UPDATE_MUTATION,
        variables: {
          input: { id: 'id', gospelStartSeconds: 60, gospelEndSeconds: 60 }
        }
      })

      expect(result).toHaveProperty('data.videoUpdate.gospelEndSeconds', 60)
      expect(prismaMock.video.update).toHaveBeenCalled()
    })
  })

  describe('entity', () => {
    const VIDEO = graphql(`
      query CoreVideo {
        _entities(
          representations: [
            { __typename: "Video", id: "testId", primaryLanguageId: null }
          ]
        ) {
          ... on Video {
            id
          }
        }
      }
    `)

    it('should return video', async () => {
      prismaMock.video.findUniqueOrThrow.mockResolvedValue({
        id: 'testId',
        label: 'behindTheScenes',
        primaryLanguageId: 'primaryLanguageId',
        slug: null,
        noIndex: null,
        published: true,
        childIds: [],
        availableLanguages: [],
        locked: false,
        originId: null,
        restrictDownloadPlatforms: [],
        restrictViewPlatforms: [],
        biblicallyAccuratePortrayal: null,
        gospelEndSeconds: null,
        gospelPresentation: null,
        gospelStartSeconds: null,
        opportunityToRespond: null,
        opportunityToRespondEndSeconds: null,
        personOfJesusDisplayed: null,
        validationComments: null,
        restrictTranslations: false,
        publishedAt: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      const data = await client({
        document: VIDEO
      })
      expect(prismaMock.video.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'testId' }
      })
      expect(data).toHaveProperty('data._entities[0]', {
        id: 'testId'
      })
    })

    describe('resolveReference', () => {
      const VIDEO_WITH_VARIANT = graphql(`
        query CoreVideoWithVariant {
          _entities(
            representations: [
              {
                __typename: "Video"
                id: "testId"
                primaryLanguageId: "spanishId"
              }
            ]
          ) {
            ... on Video {
              id
              variant {
                id
              }
            }
          }
        }
      `)

      const mockVideo: Video = {
        id: 'testId',
        label: VideoLabel.behindTheScenes,
        primaryLanguageId: 'englishId',
        slug: null,
        noIndex: null,
        published: true,
        childIds: [],
        availableLanguages: [],
        locked: false,
        originId: null,
        restrictDownloadPlatforms: [],
        restrictViewPlatforms: [],
        biblicallyAccuratePortrayal: null,
        gospelEndSeconds: null,
        gospelPresentation: null,
        gospelStartSeconds: null,
        opportunityToRespond: null,
        opportunityToRespondEndSeconds: null,
        personOfJesusDisplayed: null,
        validationComments: null,
        restrictTranslations: false,
        publishedAt: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }

      it('should use primaryLanguageId from entity reference for variant lookup', async () => {
        prismaMock.video.findUniqueOrThrow.mockResolvedValue(mockVideo)
        prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
          id: 'spanishVariantId'
        } as unknown as VideoVariant)

        const data = await client({ document: VIDEO_WITH_VARIANT })

        expect(prismaMock.videoVariant.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              languageId_videoId: {
                videoId: 'testId',
                languageId: 'spanishId'
              }
            })
          })
        )
        expect(data).toHaveProperty('data._entities[0]', {
          id: 'testId',
          variant: { id: 'spanishVariantId' }
        })
      })

      it('should resolve different languages for the same video in a batch', async () => {
        const VIDEO_BATCH = graphql(`
          query CoreVideoBatch {
            _entities(
              representations: [
                {
                  __typename: "Video"
                  id: "testId"
                  primaryLanguageId: "lang1"
                }
                {
                  __typename: "Video"
                  id: "testId"
                  primaryLanguageId: "lang2"
                }
              ]
            ) {
              ... on Video {
                id
                variant {
                  id
                }
              }
            }
          }
        `)

        prismaMock.video.findUniqueOrThrow.mockResolvedValue(mockVideo)
        prismaMock.videoVariant.findUnique
          .mockResolvedValueOnce({
            id: 'variant-lang1'
          } as unknown as VideoVariant)
          .mockResolvedValueOnce({
            id: 'variant-lang2'
          } as unknown as VideoVariant)

        const data = await client({ document: VIDEO_BATCH })

        expect(prismaMock.videoVariant.findUnique).toHaveBeenCalledTimes(2)
        expect(prismaMock.videoVariant.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              languageId_videoId: {
                videoId: 'testId',
                languageId: 'lang1'
              }
            })
          })
        )
        expect(prismaMock.videoVariant.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              languageId_videoId: {
                videoId: 'testId',
                languageId: 'lang2'
              }
            })
          })
        )
        expect(data).toHaveProperty('data._entities[0]', {
          id: 'testId',
          variant: { id: 'variant-lang1' }
        })
        expect(data).toHaveProperty('data._entities[1]', {
          id: 'testId',
          variant: { id: 'variant-lang2' }
        })
      })

      it('should fall back to default language when primaryLanguageId is null', async () => {
        const VIDEO_NULL_LANG = graphql(`
          query CoreVideoNullLang {
            _entities(
              representations: [
                { __typename: "Video", id: "testId", primaryLanguageId: null }
              ]
            ) {
              ... on Video {
                id
                variant {
                  id
                }
              }
            }
          }
        `)

        prismaMock.video.findUniqueOrThrow.mockResolvedValue(mockVideo)
        prismaMock.videoVariant.findUnique.mockResolvedValueOnce({
          id: 'defaultVariantId'
        } as unknown as VideoVariant)

        await client({ document: VIDEO_NULL_LANG })

        expect(prismaMock.videoVariant.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              languageId_videoId: {
                videoId: 'testId',
                languageId: '529'
              }
            })
          })
        )
      })
    })
  })
})
