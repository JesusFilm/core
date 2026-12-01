import { swaggerUI } from '@hono/swagger-ui'
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { cors } from 'hono/cors'
import { handle } from 'hono/vercel'

import {
  DEMO_API_KEY,
  EXPOSED_HEADERS,
  checkRateLimit
} from '../../../../lib/agents/rateLimit'
import {
  AgentsError,
  getMedia,
  listLanguages
} from '../../../../lib/agents/service'

const app = new OpenAPIHono().basePath('/agents/v1')

app.use('*', cors({ origin: '*', exposeHeaders: EXPOSED_HEADERS.split(', ') }))

app.use('/media/*', async (c, next) => {
  const result = checkRateLimit(c.req.raw)
  for (const [name, value] of Object.entries(result.headers)) {
    c.header(name, value)
  }
  if (!result.ok) return c.json(result.body, result.status as 401 | 429)
  await next()
})

app.onError((err, c) => {
  if (err instanceof AgentsError) return c.json(err.toJSON(), err.status)
  console.error(err)
  return c.json(
    { error: 'internal_error', message: 'Something went wrong' },
    500
  )
})

const LanguageSchema = z
  .object({
    code: z.string().openapi({ example: 'es' }),
    name: z.string().openapi({ example: 'Español' })
  })
  .openapi('Language')

const MediaSchema = z
  .object({
    mediaId: z.string().openapi({ example: '1_jf6102-0-0' }),
    language: LanguageSchema,
    title: z.string(),
    description: z.string(),
    snippet: z.string().nullable(),
    studyQuestions: z.array(z.string()),
    bibleCitations: z.array(
      z.object({
        book: z.string(),
        osisId: z.string(),
        reference: z.string().openapi({ example: 'Luke 1:1-2:20' })
      })
    ),
    durationSeconds: z.number(),
    imageUrl: z.string().nullable(),
    hls: z.string().nullable().openapi({ description: 'HLS stream (.m3u8)' }),
    shareUrl: z.string().nullable(),
    downloadable: z.boolean(),
    mp4: z.array(
      z.object({
        quality: z.string(),
        width: z.number(),
        height: z.number(),
        sizeInBytes: z.number(),
        url: z.string()
      })
    ),
    untranslated: z.array(z.string()).openapi({
      description:
        'Optional fields with no translation in this language. They are null or empty, never English.'
    })
  })
  .openapi('Media')

const ErrorSchema = z
  .object({
    error: z.enum([
      'media_not_found',
      'language_not_supported',
      'translation_incomplete',
      'invalid_api_key',
      'rate_limited'
    ]),
    message: z.string(),
    mediaId: z.string().optional(),
    language: z.string().optional(),
    missing: z.array(z.string()).optional(),
    supportedLanguages: z.array(z.string()).optional()
  })
  .openapi('Error')

const MediaIdParam = z.string().openapi({
  param: { name: 'mediaId', in: 'path' },
  example: '1_jf6102-0-0'
})

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } }
})

const languagesRoute = createRoute({
  method: 'get',
  path: '/media/{mediaId}/languages',
  operationId: 'listLanguages',
  summary: 'List the language codes this media is fully available in',
  request: { params: z.object({ mediaId: MediaIdParam }) },
  responses: {
    200: {
      description: 'Supported languages',
      content: {
        'application/json': {
          schema: z.object({
            mediaId: z.string(),
            languages: z.array(LanguageSchema)
          })
        }
      }
    },
    404: errorResponse('Unknown media id')
  }
})

const mediaRoute = createRoute({
  method: 'get',
  path: '/media/{mediaId}/{language}',
  operationId: 'getMedia',
  summary:
    'Get video files and translated metadata for one media in one language',
  description:
    'Returns HLS, MP4 downloads, share link, title, description, snippet, study questions and Bible citations in exactly the requested language. Never falls back to another language.',
  request: {
    params: z.object({
      mediaId: MediaIdParam,
      language: z.string().openapi({
        param: { name: 'language', in: 'path' },
        description: 'BCP-47 code',
        example: 'es'
      })
    })
  },
  responses: {
    200: {
      description: 'Media in the requested language',
      content: { 'application/json': { schema: MediaSchema } }
    },
    404: errorResponse(
      'Unknown media id, or no video in this language (see supportedLanguages)'
    ),
    422: errorResponse(
      'Video exists but title or description is not translated (see supportedLanguages)'
    ),
    429: errorResponse('Rate limited')
  }
})

app.openapi(languagesRoute, async (c) => {
  const { mediaId } = c.req.valid('param')
  return c.json({ mediaId, languages: await listLanguages(mediaId) }, 200)
})

app.openapi(mediaRoute, async (c) => {
  const { mediaId, language } = c.req.valid('param')
  return c.json(await getMedia(mediaId, language), 200)
})

app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: {
    version: '0.1.0',
    title: 'Arclight for agents',
    description: `One call: media id + BCP-47 code. Optional header x-api-key: ${DEMO_API_KEY} (60/min); without a key 10/min per IP.`
  },
  servers: [{ url: '/' }]
})

app.get('/docs', swaggerUI({ url: '/agents/v1/openapi.json' }))

export const GET = handle(app)
export const OPTIONS = handle(app)
