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
import {
  LanguagesSchema,
  SearchResponseSchema,
  VideoChildrenSchema,
  VideoSchema
} from '../../../../lib/agents/schemas'
import { COLLECTIONS } from '../../../../lib/agents/service'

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

const UNLIMITED_PATHS = new Set(['/agents/v1/docs', '/agents/v1/openapi.json'])

app.use('*', async (c, next) => {
  if (UNLIMITED_PATHS.has(c.req.path)) {
    return next()
  }
  const result = await checkRateLimit(c.req.raw)
  for (const [name, value] of Object.entries(result.headers)) {
    c.header(name, value)
  }
  if (!result.ok) return c.json(result.body, result.status as 401 | 429)
  await next()
})

app.use('*', async (c, next) => {
  await next()
  if (c.res.status !== 200 || UNLIMITED_PATHS.has(c.req.path)) return
  c.res.headers.set('Cache-Control', 'public, max-age=300')
})

app.onError((err, c) => {
  if (err instanceof AgentsError) return c.json(err.toJSON(), err.status)
  console.error(err)
  return c.json(
    { error: 'internal_error', message: 'Something went wrong' },
    500
  )
})

const LanguageQuery = z.string().optional().openapi({
  description: 'BCP-47 code. Defaults to en. Never falls back.',
  example: 'es'
})

const PageLimit = z.coerce
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .openapi({ description: 'Page size, 1 to 50. Defaults to 20.', example: 20 })

const PageCursor = z.string().optional().openapi({
  description: 'nextCursor from the previous page',
  example: '20'
})

const ErrorSchema = z
  .object({
    error: z.enum([
      'not_offered',
      'video_not_found',
      'bad_request',
      'invalid_api_key',
      'rate_limited',
      'upstream_error',
      'internal_error'
    ]),
    message: z.string(),
    videoId: z.string().optional(),
    language: z.string().optional(),
    languages: z.array(z.string()).optional().openapi({
      description: 'On not_offered: the codes to retry with'
    })
  })
  .openapi('Error')

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } }
})

const commonErrors = {
  401: errorResponse('Unknown x-api-key'),
  429: errorResponse('Rate limited'),
  500: errorResponse('Unexpected server error'),
  502: errorResponse('The video catalog upstream failed')
}

const VideoIdParam = z.object({
  id: z.string().openapi({
    param: { name: 'id', in: 'path' },
    description: 'Video id from search results or children',
    example: '1_jf6102-0-0'
  })
})

const languagesResponse = {
  description: 'Offered languages',
  content: {
    'application/json': {
      schema: LanguagesSchema
    }
  }
}

const searchRoute = createRoute({
  method: 'get',
  path: '/search',
  operationId: 'searchVideos',
  summary: 'Search JESUS, Magdalena and the LUMO gospels in one language',
  description:
    'Films, collections and their clips. Matches every word of q against titles in the requested language. Omit q to list everything offered in that language. Page with cursor.',
  request: {
    query: z.object({
      language: LanguageQuery,
      q: z.string().optional().openapi({
        description: 'Words to match against titles in the language',
        example: 'jesús'
      }),
      collection: z
        .string()
        .optional()
        .openapi({
          description: 'Limit to one collection',
          enum: [...COLLECTIONS],
          example: 'LUMO'
        }),
      limit: PageLimit,
      cursor: PageCursor
    })
  },
  responses: {
    200: {
      description: 'Matches',
      content: {
        'application/json': {
          schema: SearchResponseSchema
        }
      }
    },
    400: errorResponse('Bad collection, cursor or limit'),
    404: errorResponse('Language not offered (retry with languages)'),
    ...commonErrors
  }
})

const videoRoute = createRoute({
  method: 'get',
  path: '/videos/{id}',
  operationId: 'getVideo',
  summary: 'Get one video in one language: embed, files and translated text',
  description:
    'Returns media (iframe embed, HLS, MP4, share link), translated text and the first 20 children, all in exactly the requested language. Collections have media null; use their children. Never falls back: an unoffered or invalid language is a 404 not_offered listing the languages to retry with.',
  request: {
    params: VideoIdParam,
    query: z.object({ language: LanguageQuery })
  },
  responses: {
    200: {
      description: 'Video in the requested language',
      content: { 'application/json': { schema: VideoSchema } }
    },
    404: errorResponse('Video not found, or not offered in that language'),
    ...commonErrors
  }
})

const childrenRoute = createRoute({
  method: 'get',
  path: '/videos/{id}/children',
  operationId: 'listChildren',
  summary: 'Page through the children of a video in one language',
  description:
    'Children not offered in the language are omitted and counted in omittedChildren, never shown in another language.',
  request: {
    params: VideoIdParam,
    query: z.object({
      language: LanguageQuery,
      limit: PageLimit,
      cursor: PageCursor
    })
  },
  responses: {
    200: {
      description: 'One page of children',
      content: {
        'application/json': {
          schema: VideoChildrenSchema
        }
      }
    },
    400: errorResponse('Bad cursor or limit'),
    404: errorResponse('Video not found, or not offered in that language'),
    ...commonErrors
  }
})

const videoLanguagesRoute = createRoute({
  method: 'get',
  path: '/videos/{id}/languages',
  operationId: 'listVideoLanguages',
  summary: 'List the languages one video is offered in',
  description:
    'Every language you can pass to getVideo or listChildren for this video without a not_offered error.',
  request: { params: VideoIdParam },
  responses: {
    200: languagesResponse,
    404: errorResponse('Video not found'),
    ...commonErrors
  }
})

const languagesRoute = createRoute({
  method: 'get',
  path: '/languages',
  operationId: 'listLanguages',
  summary: 'List every offered language',
  description:
    'Every language search accepts. A single video may be offered in fewer; check listVideoLanguages.',
  responses: { 200: languagesResponse, ...commonErrors }
})

app.openapi(searchRoute, async (c) => {
  const { language, q, collection, limit, cursor } = c.req.valid('query')
  return c.json(
    await agents.search({ language, query: q, collection, limit, cursor }),
    200
  )
})

app.openapi(videoRoute, async (c) => {
  const { id } = c.req.valid('param')
  const { language } = c.req.valid('query')
  return c.json(await agents.getVideo(id, language), 200)
})

app.openapi(childrenRoute, async (c) => {
  const { id } = c.req.valid('param')
  return c.json(await agents.listChildren(id, c.req.valid('query')), 200)
})

app.openapi(videoLanguagesRoute, async (c) => {
  const { id } = c.req.valid('param')
  return c.json({ languages: await agents.listVideoLanguages(id) }, 200)
})

app.openapi(languagesRoute, async (c) =>
  c.json({ languages: await agents.listLanguages() }, 200)
)

app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: {
    version: '1.0.0',
    title: 'Arclight for agents',
    description: `Search, then get. Optional header x-api-key: ${DEMO_API_KEY} (60/min per IP); without a key 10/min per IP.`
  },
  servers: [{ url: '/' }]
})

app.get('/docs', swaggerUI({ url: '/agents/v1/openapi.json' }))

export const GET = handle(app)
export const OPTIONS = handle(app)
