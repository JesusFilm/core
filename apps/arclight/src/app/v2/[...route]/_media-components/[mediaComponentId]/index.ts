import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { HTTPException } from 'hono/http-exception'

import { ResultOf, graphql } from '@core/shared/gql'

import { getApolloClient } from '../../../../../lib/apolloClient'
import { generateCacheKey } from '../../../../../lib/cache'
import { getWithStaleCacheForRequest } from '../../../../../lib/cacheBypass'
import { usesDistroDownloads } from '../../../../../lib/downloadHelpers'
import { getLanguageIdsFromTags } from '../../../../../lib/getLanguageIdsFromTags'
import { getDefaultPlatformForApiKey } from '../../../../../lib/getPlatformFromApiKey'
import { buildLinkHref } from '../../../../../lib/links'
import { getComponentType } from '../../../../../lib/mediaComponentType'
import { mediaComponentSchema } from '../../mediaComponent.schema'

import { mediaComponentLanguages } from './languages'

const GET_VIDEO = graphql(`
  query GetVideo($id: ID!, $metadataLanguageId: ID, $fallbackLanguageId: ID) {
    video(id: $id) {
      id
      label
      primaryLanguageId
      images {
        thumbnail
        videoStill
        mobileCinematicHigh
        mobileCinematicLow
        mobileCinematicVeryLow
      }
      title(languageId: $metadataLanguageId) {
        value
        language {
          bcp47
        }
      }
      fallbackTitle: title(languageId: $fallbackLanguageId) {
        value
      }
      description(languageId: $metadataLanguageId) {
        value
        language {
          bcp47
        }
      }
      fallbackDescription: description(languageId: $fallbackLanguageId) {
        value
      }
      snippet(languageId: $metadataLanguageId) {
        value
        language {
          bcp47
        }
      }
      fallbackSnippet: snippet(languageId: $fallbackLanguageId) {
        value
      }
      studyQuestions(languageId: $metadataLanguageId) {
        value
        language {
          bcp47
        }
      }
      fallbackStudyQuestions: studyQuestions(languageId: $fallbackLanguageId) {
        value
      }
      bibleCitations {
        osisId
        chapterStart
        verseStart
        chapterEnd
        verseEnd
      }
      childrenCount
      availableLanguages
      variant {
        hls
        dash
        lengthInMilliseconds
        language {
          bcp47
        }
        downloadable
        downloads {
          height
          width
          quality
          size
        }
      }
    }
  }
`)

export const mediaComponent = new OpenAPIHono()
mediaComponent.route('/languages', mediaComponentLanguages)

const QuerySchema = z.object({
  expand: z.string().optional(),
  filter: z.string().optional(),
  platform: z.string().optional(),
  apiKey: z.string().optional()
})

const ParamsSchema = z.object({
  mediaComponentId: z.string()
})

const ResponseSchema = z.object({
  ...mediaComponentSchema.shape,
  _links: z.object({
    self: z.object({
      href: z.string()
    }),
    mediaComponentLinks: z.object({
      href: z.string().url()
    }),
    mediaComponent: z.array(
      z.object({
        href: z.string().url()
      })
    ),
    sampleMediaComponentLanguage: z.object({
      href: z.string().url()
    }),
    osisBibleBooks: z.object({
      href: z.string().url()
    })
  })
})

const route = createRoute({
  method: 'get',
  path: '/',
  tags: ['Media Components'],
  summary: 'Get media component by media component id',
  description: 'Get media component by media component id',
  request: { query: QuerySchema, params: ParamsSchema },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: ResponseSchema
        }
      },
      description: 'Media component'
    },
    404: {
      description: 'Not found'
    }
  }
})

mediaComponent.openapi(route, async (c) => {
  const mediaComponentId = c.req.param('mediaComponentId')
  const expand = c.req.query('expand') ?? ''
  const filter = c.req.query('filter') ?? ''

  const apiKey = c.req.query('apiKey') ?? ''

  let platform = c.req.query('platform')
  if (!platform && apiKey) {
    platform = await getDefaultPlatformForApiKey(apiKey)
  }
  if (!platform) {
    platform = 'ios'
  }

  const metadataLanguageTags =
    c.req.query('metadataLanguageTags')?.split(',').filter(Boolean) ?? []

  const languageResult = await getLanguageIdsFromTags(metadataLanguageTags)
  if (languageResult instanceof HTTPException) {
    throw languageResult
  }

  const { metadataLanguageId, fallbackLanguageId } = languageResult

  const distroDownloads = usesDistroDownloads(apiKey)

  const cacheKey = generateCacheKey(`media-component:${mediaComponentId}`, {
    mediaComponentId,
    expand,
    filter,
    platform,
    distroDownloads,
    metadataLanguageTags
  })

  const cachedData = await getWithStaleCacheForRequest(
    c,
    cacheKey,
    async () => {
      let data
      try {
        const result = await getApolloClient().query({
          query: GET_VIDEO,
          errorPolicy: 'none',
          variables: {
            metadataLanguageId,
            fallbackLanguageId,
            id: mediaComponentId ?? ''
          }
        })
        data = result.data
      } catch (error) {
        if (error instanceof Error && error.message.includes('not found')) {
          return {
            data: {
              message: `Video not found for media component: ${mediaComponentId}`,
              logref: 404
            },
            statusCode: 404
          }
        }
        throw error
      }

      if (data.video == null) {
        return {
          data: {
            message: `Video not found for media component: ${mediaComponentId}`,
            logref: 404
          },
          statusCode: 404
        }
      }

      const video = data.video

      if (
        metadataLanguageTags.length > 0 &&
        video.title[0]?.value == null &&
        video.fallbackTitle[0]?.value == null &&
        video.snippet[0]?.value == null &&
        video.fallbackSnippet[0]?.value == null &&
        video.description[0]?.value == null &&
        video.fallbackDescription[0]?.value == null
      ) {
        return {
          data: {
            message: `No metadata found for metadata language tags: ${metadataLanguageTags.join(
              ','
            )}`,
            logref: 404
          },
          statusCode: 404
        }
      }

      const descriptorsonlyResponse = {
        mediaComponentId,
        title: video.title[0]?.value ?? video.fallbackTitle[0]?.value ?? '',
        shortDescription:
          video.snippet[0]?.value ?? video.fallbackSnippet[0]?.value ?? '',
        longDescription:
          video.description[0]?.value ??
          video.fallbackDescription[0]?.value ??
          '',
        studyQuestions:
          video.studyQuestions.length > 0
            ? video.studyQuestions.map((question) => question.value)
            : video.fallbackStudyQuestions.map((question) => question.value),
        metadataLanguageTag: video.title[0]?.language.bcp47 ?? 'en',
        _links: {
          self: {
            href: buildLinkHref(
              `media-components/${mediaComponentId}`,
              {},
              { distroDownloads }
            )
          },
          mediaComponentLinks: {
            href: buildLinkHref(`media-component-links/${mediaComponentId}`)
          }
        }
      }

      if (filter.includes('descriptorsonly')) {
        return { data: descriptorsonlyResponse, statusCode: 200 }
      }

      const componentType = getComponentType(
        video.variant?.hls,
        video.variant?.dash
      )

      const responseData = {
        mediaComponentId,
        componentType,
        subType: video.label,
        contentType: componentType === 'content' ? 'video' : 'none',
        imageUrls: {
          thumbnail:
            video.images.find((image) => image.thumbnail != null)?.thumbnail ??
            '',
          videoStill:
            video.images.find((image) => image.videoStill != null)
              ?.videoStill ?? '',
          mobileCinematicHigh:
            video.images.find((image) => image.mobileCinematicHigh != null)
              ?.mobileCinematicHigh ?? '',
          mobileCinematicLow:
            video.images.find((image) => image.mobileCinematicLow != null)
              ?.mobileCinematicLow ?? '',
          mobileCinematicVeryLow:
            video.images.find((image) => image.mobileCinematicVeryLow != null)
              ?.mobileCinematicVeryLow ?? ''
        },
        lengthInMilliseconds: video.variant?.lengthInMilliseconds ?? 0,
        containsCount: video.childrenCount,
        isDownloadable:
          componentType === 'content' && (video.variant?.downloadable ?? false),
        downloadSizes: {
          approximateSmallDownloadSizeInBytes:
            video.variant?.downloads.find((d) => d.quality === 'low')?.size ??
            0,
          approximateLargeDownloadSizeInBytes:
            video.variant?.downloads.find((d) => d.quality === 'high')?.size ??
            0
        },
        bibleCitations: video.bibleCitations.map((citation) => ({
          osisBibleBook: citation.osisId,
          chapterStart: citation.chapterStart,
          verseStart: citation.verseStart,
          chapterEnd: citation.chapterEnd,
          verseEnd: citation.verseEnd
        })),
        ...(expand.includes('languageIds')
          ? { languageIds: video.availableLanguages.map((id) => Number(id)) }
          : {}),
        primaryLanguageId: Number(video.primaryLanguageId),
        title: video.title[0]?.value ?? video.fallbackTitle[0]?.value ?? '',
        shortDescription:
          video.snippet[0]?.value ?? video.fallbackSnippet[0]?.value ?? '',
        longDescription:
          video.description[0]?.value ??
          video.fallbackDescription[0]?.value ??
          '',
        studyQuestions:
          video.studyQuestions.length > 0
            ? video.studyQuestions.map((question) => question.value)
            : video.fallbackStudyQuestions.map((question) => question.value),
        metadataLanguageTag: video.title[0]?.language.bcp47 ?? 'en',
        _links: {
          sampleMediaComponentLanguage: {
            href: buildLinkHref(
              `media-components/${mediaComponentId}/languages/529`,
              { platform },
              { distroDownloads }
            )
          },
          osisBibleBooks: {
            href: buildLinkHref('taxonomies/osisBibleBooks')
          },
          self: {
            href: buildLinkHref(
              `media-components/${mediaComponentId}`,
              { platform },
              { distroDownloads }
            )
          },
          mediaComponentLinks: {
            href: buildLinkHref(`media-component-links/${mediaComponentId}`)
          }
        }
      }

      return { data: responseData, statusCode: 200 }
    }
  )

  return c.json(cachedData.data, cachedData.statusCode as 200 | 404 | 500)
})
