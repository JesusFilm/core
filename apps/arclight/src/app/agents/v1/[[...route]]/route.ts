import { swaggerUI } from '@hono/swagger-ui'
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { cors } from 'hono/cors'
import { handle } from 'hono/vercel'

import { AgentsError, agents } from '../../../../lib/agents'
import {
  DEMO_API_KEY,
  EXPOSED_HEADERS,
  checkRateLimit
} from '../../../../lib/agents/rateLimit'

const app = new OpenAPIHono({
  defaultHook: (result, c) => {
    if (result.success) return
    const issue = result.error.issues[0]
    return c.json(
      {
        error: 'bad_request',
        message: `${issue?.path.join('.') ?? 'request'}: ${issue?.message ?? 'invalid'}`
      },
      400
    )
  }
}).basePath('/agents/v1')

app.use('*', cors({ origin: '*', exposeHeaders: EXPOSED_HEADERS.split(', ') }))

app.use('*', async (c, next) => {
  if (c.req.path.endsWith('/docs') || c.req.path.endsWith('/openapi.json')) {
    return next()
  }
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
    name: z.string().openapi({ example: 'Spanish, Latin American' })
  })
  .openapi('Language')

const SearchResultSchema = z
  .object({
    mediaId: z.string().openapi({ example: '1_jf6102-0-0' }),
    kind: z.string().openapi({ example: 'segment' }),
    collection: z.string().openapi({ example: 'JESUS' }),
    parentMediaId: z.string().nullable(),
    title: z.string(),
    durationSeconds: z.number(),
    imageUrl: z.string().nullable()
  })
  .openapi('SearchResult')

const MediaSchema = z
  .object({
    mediaId: z.string().openapi({ example: '1_jf6102-0-0' }),
    kind: z.string(),
    collection: z.string().openapi({ example: 'JESUS' }),
    language: LanguageSchema,
    title: z.string(),
    description: z.string(),
    snippet: z.string().nullable(),
    studyQuestions: z.array(z.string()),
    bibleCitations: z.array(
      z.object({
        book: z.string(),
        osisId: z.string(),
        reference: z.string().openapi({ example: 'Lucas 1:1-2:20' })
      })
    ),
    durationSeconds: z.number(),
    imageUrl: z.string().nullable(),
    embed: z.object({
      url: z.string().openapi({ description: 'Player URL for an iframe src' }),
      html: z
        .string()
        .openapi({ description: 'Responsive 16:9 iframe, paste as-is' })
    }),
    hls: z.string().nullable().openapi({ description: 'HLS stream (.m3u8)' }),
    mp4: z.array(
      z.object({
        quality: z.string(),
        width: z.number(),
        height: z.number(),
        sizeInBytes: z.number(),
        url: z.string()
      })
    ),
    shareUrl: z.string().nullable(),
    untranslated: z.array(z.string()).openapi({
      description:
        'Optional fields with no translation in this language. They are null or empty, never another language.'
    })
  })
  .openapi('Media')

const ErrorSchema = z
  .object({
    error: z.enum([
      'media_not_offered',
      'language_not_offered',
      'bad_request',
      'invalid_api_key',
      'rate_limited'
    ]),
    message: z.string(),
    mediaId: z.string().optional(),
    language: z.string().optional(),
    reason: z.enum(['no_video', 'not_translated']).optional(),
    supportedLanguages: z.array(z.string()).optional()
  })
  .openapi('Error')

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } }
})

const MediaIdParam = z.string().openapi({
  param: { name: 'mediaId', in: 'path' },
  example: '1_jf6102-0-0'
})

const searchRoute = createRoute({
  method: 'get',
  path: '/search',
  operationId: 'searchMedia',
  summary: 'Search JESUS, Magdalena and the LUMO gospels in one language',
  description:
    'Matches every word of q against titles in the requested language. Omit q to list everything offered in that language. Only media offered in that language are returned.',
  request: {
    query: z.object({
      language: z
        .string()
        .openapi({ description: 'BCP-47 code', example: 'es' }),
      q: z.string().optional().openapi({ example: 'jesús' }),
      collection: z.string().optional().openapi({
        description: 'Limit to one collection: JESUS, Magdalena or LUMO',
        example: 'LUMO'
      }),
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .openapi({ example: 20 })
    })
  },
  responses: {
    200: {
      description: 'Matches',
      content: {
        'application/json': {
          schema: z.object({
            language: LanguageSchema,
            query: z.string(),
            total: z.number(),
            results: z.array(SearchResultSchema)
          })
        }
      }
    },
    400: errorResponse('Missing language'),
    404: errorResponse('Language not offered (see supportedLanguages)'),
    429: errorResponse('Rate limited')
  }
})

const mediaRoute = createRoute({
  method: 'get',
  path: '/media/{mediaId}/{language}',
  operationId: 'getMedia',
  summary: 'Get one media in one language: embed, files and translated text',
  description:
    'Returns an iframe embed, HLS, MP4 downloads, share link, title, description, snippet, study questions and Bible citations in exactly the requested language. Never falls back to another language.',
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
      'Media or language not offered (see supportedLanguages)'
    ),
    429: errorResponse('Rate limited')
  }
})

const languagesRoute = createRoute({
  method: 'get',
  path: '/media/{mediaId}/languages',
  operationId: 'listLanguages',
  summary: 'List the language codes one media is offered in',
  request: { params: z.object({ mediaId: MediaIdParam }) },
  responses: {
    200: {
      description: 'Offered languages',
      content: {
        'application/json': {
          schema: z.object({
            mediaId: z.string(),
            languages: z.array(LanguageSchema)
          })
        }
      }
    },
    404: errorResponse('Media not offered')
  }
})

app.openapi(searchRoute, async (c) => {
  const { language, q, collection, limit } = c.req.valid('query')
  return c.json(
    await agents.search({ language, query: q, collection, limit }),
    200
  )
})

app.openapi(languagesRoute, async (c) => {
  const { mediaId } = c.req.valid('param')
  return c.json(
    { mediaId, languages: await agents.listLanguages(mediaId) },
    200
  )
})

app.openapi(mediaRoute, async (c) => {
  const { mediaId, language } = c.req.valid('param')
  return c.json(await agents.getMedia(mediaId, language), 200)
})

app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: {
    version: '1.0.0',
    title: 'Arclight for agents',
    description: `Search, then get. Optional header x-api-key: ${DEMO_API_KEY} (60/min); without a key 10/min per IP.`
  },
  servers: [{ url: '/' }]
})

app.get('/docs', swaggerUI({ url: '/agents/v1/openapi.json' }))

export const GET = handle(app)
export const OPTIONS = handle(app)
