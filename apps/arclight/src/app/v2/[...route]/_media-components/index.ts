import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { timeout } from 'hono/timeout'

import {
  Platform,
  VideoLabel,
  prisma as mediaPrisma
} from '@core/prisma/media/client'
import {
  languagesFor,
  videosOfferingLanguages
} from '@core/prisma/media/derivedLanguages'

import { generateCacheKey } from '../../../../lib/cache'
import { getWithStaleCacheForRequest } from '../../../../lib/cacheBypass'
import {
  getLanguageDetailsFromTags,
  getPreferredContent,
  getPreferredItems
} from '../../../../lib/getLanguageIdsFromTags'
import { getImageUrl } from '../../../../lib/imageHelper'
import { getComponentType } from '../../../../lib/mediaComponentType'

import { mediaComponent } from './[mediaComponentId]'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const QuerySchema = z.object({
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional(),
  subTypes: z.string().optional(),
  languageIds: z.string().optional(),
  ids: z.string().optional(),
  apiKey: z.string().optional()
})

export const MediaComponentSchema = z.object({
  mediaComponentId: z.string(),
  componentType: z.string(),
  subType: z.string(),
  contentType: z.string(),
  imageUrls: z.object({
    thumbnail: z.string(),
    videoStill: z.string(),
    mobileCinematicHigh: z.string(),
    mobileCinematicLow: z.string(),
    mobileCinematicVeryLow: z.string()
  }),
  lengthInMilliseconds: z.number(),
  containsCount: z.number(),
  isDownloadable: z.boolean(),
  downloadSizes: z.object({
    approximateSmallDownloadSizeInBytes: z.number(),
    approximateLargeDownloadSizeInBytes: z.number()
  }),
  bibleCitations: z.array(
    z.object({
      osisBibleBook: z.string(),
      chapterStart: z.number().nullable(),
      verseStart: z.number().nullable(),
      chapterEnd: z.number().nullable(),
      verseEnd: z.number().nullable()
    })
  ),
  primaryLanguageId: z.number(),
  title: z.string(),
  shortDescription: z.string(),
  longDescription: z.string(),
  studyQuestions: z.array(z.string()),
  metadataLanguageTag: z.string()
})

const ResponseSchema = z.object({
  page: z.number(),
  limit: z.number(),
  pages: z.number(),
  total: z.number(),
  apiSessionId: z.string(),
  _links: z.object({
    self: z.object({
      href: z.string()
    }),
    first: z.object({
      href: z.string()
    }),
    last: z.object({
      href: z.string()
    }),
    next: z
      .object({
        href: z.string()
      })
      .optional(),
    previous: z
      .object({
        href: z.string()
      })
      .optional()
  }),
  _embedded: z.object({
    mediaComponents: z.array(MediaComponentSchema)
  })
})

const route = createRoute({
  method: 'get',
  path: '/',
  tags: ['Media Components'],
  summary: 'Get media components',
  description: 'Get media components',
  request: {
    query: QuerySchema
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: ResponseSchema
        }
      },
      description: 'Media components'
    }
  },
  middleware: [timeout(60000)]
})

export const mediaComponents = new OpenAPIHono()
mediaComponents.route('/:mediaComponentId', mediaComponent)

// The detail route goes through api-media, which hides a video from any client
// named in its restrictViewPlatforms. This route reads Prisma directly, so it
// has to apply the same rule or it lists videos whose detail returns 404.
// Mirrors the filter api-media's own videos query applies.
const visibleToArclight = {
  NOT: { restrictViewPlatforms: { has: Platform.arclight } }
}

mediaComponents.openapi(route, async (c) => {
  const page = c.req.query('page') == null ? 1 : Number(c.req.query('page'))
  const limit =
    c.req.query('limit') == null ? 10000 : Number(c.req.query('limit'))
  const offset = (page - 1) * limit
  const expand = c.req.query('expand') ?? ''
  const subTypes =
    c.req.query('subTypes')?.split(',').filter(Boolean).length === 0
      ? undefined
      : c.req.query('subTypes')?.split(',').filter(Boolean)
  const languageIds =
    c.req.query('languageIds')?.split(',').filter(Boolean).length === 0
      ? undefined
      : c.req.query('languageIds')?.split(',').filter(Boolean)
  const ids =
    c.req.query('ids')?.split(',').filter(Boolean).length === 0
      ? undefined
      : c.req.query('ids')?.split(',').filter(Boolean)
  const metadataLanguageTags = c.req
    .query('metadataLanguageTags')
    ?.split(',')
    .filter(Boolean) ?? ['en']
  const apiSessionId = c.req.query('apiSessionId') ?? '6622f10d2260a8.05128925'

  const cacheKey = generateCacheKey([
    'media-components',
    page.toString(),
    limit.toString(),
    expand,
    ...(subTypes ?? []).slice(0, 20),
    ...(languageIds ?? []).slice(0, 20),
    ...(ids ?? []).slice(0, 20),
    ...metadataLanguageTags.slice(0, 20)
  ])

  const response = await getWithStaleCacheForRequest(c, cacheKey, async () => {
    const metadataLanguages =
      await getLanguageDetailsFromTags(metadataLanguageTags)
    const metadataLanguageIds = metadataLanguages.map((lang) => lang.id)

    // AND, so it narrows rather than replaces the filters on `ids` and on
    // metadata languages (a top-level OR).
    const languageFilter =
      languageIds != null
        ? { AND: [await videosOfferingLanguages(languageIds)] }
        : {}

    let videos
    let totalCount: number
    try {
      const result = await mediaPrisma.$transaction(async (tx) => {
        const videosResult = await tx.video.findMany({
          select: {
            id: true,
            label: true,
            primaryLanguageId: true,
            images: true,
            title: {
              select: {
                value: true,
                languageId: true
              },
              where: {
                languageId: { in: metadataLanguageIds }
              }
            },
            description: {
              select: {
                value: true,
                languageId: true
              },
              where: {
                languageId: { in: metadataLanguageIds }
              }
            },
            snippet: {
              select: {
                value: true,
                languageId: true
              },
              where: {
                languageId: { in: metadataLanguageIds }
              }
            },
            studyQuestions: {
              select: {
                value: true,
                languageId: true
              },
              where: {
                languageId: { in: metadataLanguageIds }
              }
            },
            bibleCitation: {
              select: {
                osisId: true,
                chapterStart: true,
                verseStart: true,
                chapterEnd: true,
                verseEnd: true
              }
            },
            children: true,
            // Must match the Variant the detail route reports (the
            // `video.variant` GraphQL field): the published one in English.
            // An unfiltered `take: 1` returns whichever Variant row Postgres
            // reads first, which for a Video in many languages is arbitrary.
            variants: {
              select: {
                hls: true,
                dash: true,
                lengthInMilliseconds: true,
                languageId: true,
                downloadable: true,
                downloads: {
                  select: {
                    quality: true,
                    size: true
                  }
                }
              },
              where: { languageId: '529', published: true },
              take: 1
            }
          },
          skip: offset,
          take: limit,
          where: {
            ...visibleToArclight,
            ...(ids ? { id: { in: ids } } : {}),
            ...languageFilter,
            ...(subTypes ? { label: { in: subTypes as VideoLabel[] } } : {}),
            ...(metadataLanguageTags.length > 0
              ? {
                  OR: [
                    {
                      title: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    },
                    {
                      description: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    },
                    {
                      studyQuestions: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    }
                  ]
                }
              : {})
          }
        })

        const totalCountResult = await tx.video.count({
          where: {
            ...visibleToArclight,
            ...(ids ? { id: { in: ids } } : {}),
            ...languageFilter,
            ...(subTypes ? { label: { in: subTypes as VideoLabel[] } } : {}),
            ...(metadataLanguageTags.length > 0
              ? {
                  OR: [
                    {
                      title: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    },
                    {
                      description: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    },
                    {
                      studyQuestions: {
                        some: {
                          languageId: { in: metadataLanguageIds }
                        }
                      }
                    }
                  ]
                }
              : {})
          }
        })

        return { videos: videosResult, totalCount: totalCountResult }
      })

      videos = result.videos
      totalCount = result.totalCount
    } catch (error) {
      if (error instanceof Error && error.message.includes('not found')) {
        return {
          data: {
            page,
            limit,
            pages: 1,
            total: 0,
            apiSessionId: apiSessionId,
            _links: {
              self: {
                href: `http://api.arclight.org/v2/media-components?${new URLSearchParams(c.req.query()).toString()}`
              },
              first: {
                href: `http://api.arclight.org/v2/media-components?${new URLSearchParams({ ...c.req.query(), page: '1' }).toString()}`
              },
              last: {
                href: `http://api.arclight.org/v2/media-components?${new URLSearchParams({ ...c.req.query(), page: '1' }).toString()}`
              }
            },
            _embedded: { mediaComponents: [] }
          },
          statusCode: 200
        }
      }
      throw error
    }

    const queryObject = {
      ...c.req.query(),
      page: page.toString(),
      limit: limit.toString()
    }

    const lastPage =
      Math.ceil(totalCount / limit) === 0 ? 1 : Math.ceil(totalCount / limit)

    const availableLanguages = expand.includes('languageIds')
      ? await languagesFor(videos.map(({ id }) => id))
      : new Map<string, string[]>()

    const mediaComponents = videos.map((video) => {
      const hdImage = video.images.find((img) => img.aspectRatio === 'hd')
      const bannerImage = video.images.find(
        (img) => img.aspectRatio === 'banner'
      )

      const variant = video.variants[0]
      const componentType = getComponentType(variant?.hls, variant?.dash)
      // Same rule as the detail route: the published English Variant's flag,
      // but only for content. A container has no video file of its own, so
      // its (possibly generated) parent Variant must not offer a download
      // whose URL would 404.
      const isDownloadable =
        componentType === 'content' && (variant?.downloadable ?? false)

      const titleContent = getPreferredContent(video.title, metadataLanguages)
      const shortDescriptionContent = getPreferredContent(
        video.snippet,
        metadataLanguages
      )
      const longDescriptionContent = getPreferredContent(
        video.description,
        metadataLanguages
      )

      return {
        mediaComponentId: video.id,
        componentType,
        subType: video.label,
        contentType: componentType === 'content' ? 'video' : 'none',
        imageUrls: {
          thumbnail: getImageUrl(hdImage?.id, 'thumbnail'),
          videoStill: getImageUrl(hdImage?.id, 'videoStill'),
          mobileCinematicHigh: getImageUrl(
            bannerImage?.id,
            'mobileCinematicHigh'
          ),
          mobileCinematicLow: getImageUrl(
            bannerImage?.id,
            'mobileCinematicLow'
          ),
          mobileCinematicVeryLow: getImageUrl(
            bannerImage?.id,
            'mobileCinematicVeryLow'
          )
        },
        lengthInMilliseconds: variant?.lengthInMilliseconds ?? 0,
        containsCount: video.children.length,
        isDownloadable,
        downloadSizes: {
          approximateSmallDownloadSizeInBytes:
            variant?.downloads.find((d) => d.quality === 'low')?.size ?? 0,
          approximateLargeDownloadSizeInBytes:
            variant?.downloads.find((d) => d.quality === 'high')?.size ?? 0
        },
        bibleCitations: video.bibleCitation.map((citation) => ({
          osisBibleBook: citation.osisId,
          chapterStart:
            citation.chapterStart === -1 ? null : citation.chapterStart,
          verseStart: citation.verseStart === -1 ? null : citation.verseStart,
          chapterEnd: citation.chapterEnd === -1 ? null : citation.chapterEnd,
          verseEnd: citation.verseEnd === -1 ? null : citation.verseEnd
        })),
        primaryLanguageId: Number(video.primaryLanguageId),
        title: titleContent.value,
        shortDescription: shortDescriptionContent.value,
        longDescription: longDescriptionContent.value,
        studyQuestions: getPreferredItems(
          video.studyQuestions,
          metadataLanguages
        ),
        metadataLanguageTag:
          titleContent.bcp47 ??
          longDescriptionContent.bcp47 ??
          shortDescriptionContent.bcp47 ??
          'en',
        ...(expand.includes('languageIds')
          ? {
              languageIds: (availableLanguages.get(video.id) ?? []).map(Number)
            }
          : {})
      }
    })

    const queryString = new URLSearchParams(queryObject).toString()
    const firstQueryString = new URLSearchParams({
      ...queryObject,
      page: '1'
    }).toString()
    const lastQueryString = new URLSearchParams({
      ...queryObject,
      page: lastPage.toString()
    }).toString()
    const nextQueryString = new URLSearchParams({
      ...queryObject,
      page: (page + 1).toString()
    }).toString()
    const previousQueryString = new URLSearchParams({
      ...queryObject,
      page: (page - 1).toString()
    }).toString()

    return {
      data: {
        page,
        limit,
        pages: lastPage,
        total: totalCount,
        apiSessionId: apiSessionId,
        _links: {
          self: {
            href: `http://api.arclight.org/v2/media-components?${queryString}`
          },
          first: {
            href: `http://api.arclight.org/v2/media-components?${firstQueryString}`
          },
          last: {
            href: `http://api.arclight.org/v2/media-components?${lastQueryString}`
          },
          ...(page < lastPage && {
            next: {
              href: `http://api.arclight.org/v2/media-components?${nextQueryString}`
            }
          }),
          ...(page > 1 && {
            previous: {
              href: `http://api.arclight.org/v2/media-components?${previousQueryString}`
            }
          })
        },
        _embedded: {
          mediaComponents
        }
      },
      statusCode: 200
    }
  })

  return c.json(response.data)
})
