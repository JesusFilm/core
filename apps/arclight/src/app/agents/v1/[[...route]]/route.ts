import { swaggerUI } from '@hono/swagger-ui'
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { cors } from 'hono/cors'
import { routePath } from 'hono/route'
import { handle } from 'hono/vercel'

import { AgentsError, agents } from '../../../../lib/agents'
import { LLMS_TXT_PATH, buildLlmsTxt } from '../../../../lib/agents/llmsTxt'
import {
  DEMO_API_KEY,
  EXPOSED_HEADERS,
  checkRateLimit
} from '../../../../lib/agents/rateLimit'
import { COLLECTIONS } from '../../../../lib/agents/service'
import { logger as parentLogger } from '../../../../logger'

const logger = parentLogger.child({ module: 'agents' })

const app = new OpenAPIHono<{ Variables: { errorCode?: string } }>({
  defaultHook: (result, c) => {
    if (result.success) return
    const issue = result.error.issues[0]
    c.set('errorCode', 'bad_request')
    return c.json(
      {
        error: 'bad_request',
        message: `${issue?.path.join('.') ?? 'request'}: ${issue?.message ?? 'invalid'}`
      },
      400
    )
  }
}).basePath('/agents/v1')

const operationIds = new Map<string, string>()

const LOGGABLE_LANGUAGE = /^[A-Za-z0-9-]{1,35}$/

function keyLabel(request: Request): 'anonymous' | 'keyed' {
  const apiKey =
    request.headers.get('x-api-key') ??
    new URL(request.url).searchParams.get('apiKey')
  return apiKey != null && apiKey !== '' ? 'keyed' : 'anonymous'
}

app.use('*', async (c, next) => {
  const startedAt = performance.now()
  await next()
  const path = routePath(c, -1)
  const rawLanguage = c.req.query('language')
  const language =
    rawLanguage != null && LOGGABLE_LANGUAGE.test(rawLanguage)
      ? rawLanguage
      : undefined
  const errorCode =
    c.error instanceof AgentsError ? c.error.code : c.get('errorCode')
  logger.info({
    surface: 'rest',
    operation: operationIds.get(path) ?? path,
    status: c.res.status,
    durationMs: Math.round(performance.now() - startedAt),
    keyLabel: keyLabel(c.req.raw),
    ...(language != null ? { language } : {}),
    ...(errorCode != null ? { errorCode } : {})
  })
})

app.use(
  '*',
  cors({ origin: '*', exposeHeaders: [...EXPOSED_HEADERS.split(', '), 'Link'] })
)

app.use('*', async (c, next) => {
  c.header('Link', `<${LLMS_TXT_PATH}>; rel="describedby"`)
  await next()
})

const UNLIMITED_PATHS = new Set([
  '/agents/v1/docs',
  '/agents/v1/openapi.json',
  LLMS_TXT_PATH
])

app.use('*', async (c, next) => {
  if (UNLIMITED_PATHS.has(c.req.path)) {
    return next()
  }
  const result = await checkRateLimit(c.req.raw)
  for (const [name, value] of Object.entries(result.headers)) {
    c.header(name, value)
  }
  if (!result.ok) {
    c.set('errorCode', result.body?.error)
    return c.json(result.body, result.status as 401 | 429)
  }
  await next()
})

app.use('*', async (c, next) => {
  await next()
  if (c.res.status !== 200 || UNLIMITED_PATHS.has(c.req.path)) return
  c.res.headers.set('Cache-Control', 'public, max-age=300')
})

app.onError((err, c) => {
  if (err instanceof AgentsError) return c.json(err.toJSON(), err.status)
  logger.error({ err }, 'Unhandled agents error')
  c.set('errorCode', 'internal_error')
  return c.json(
    { error: 'internal_error', message: 'Something went wrong' },
    500
  )
})

const LanguageSchema = z
  .object({
    bcp47: z.string().openapi({ example: 'es' }),
    name: z.string().openapi({ example: 'Spanish, Latin American' }),
    nativeName: z.string().openapi({ example: 'Español' })
  })
  .openapi('Language')

const LanguageQuery = z.string().optional().openapi({
  description: 'BCP-47 code. Defaults to en. Never falls back.',
  example: 'es'
})

const ParentSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf-0-0' }),
    title: z.string().nullable().openapi({
      description: 'null if the parent is not offered in this language'
    })
  })
  .nullable()
  .openapi('Parent')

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

const SearchResultSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    type: z.string().openapi({ example: 'segment' }),
    collection: z.string().openapi({ example: 'JESUS' }),
    parent: ParentSchema,
    title: z.string(),
    durationSeconds: z.number().nullable(),
    imageUrl: z.string().nullable()
  })
  .openapi('SearchResult')

const ChildSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    title: z.string(),
    durationSeconds: z.number().nullable(),
    imageUrl: z.string().nullable(),
    order: z
      .number()
      .openapi({ description: 'Position among all children, 1-based' }),
    type: z.string().openapi({ example: 'segment' })
  })
  .openapi('Child')

const childrenFields = {
  childrenCount: z
    .number()
    .openapi({ description: 'Children offered in this language' }),
  omittedChildren: z.number().openapi({
    description:
      'Children left out because they are not offered in this language'
  })
}

const MediaSchema = z
  .object({
    durationSeconds: z.number(),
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
    shareUrl: z.string().nullable()
  })
  .nullable()
  .openapi('Media', {
    description:
      'null for collections, which have no video of their own, and for videos with no playable stream in this language'
  })

const VideoSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    type: z.string().openapi({ example: 'segment' }),
    collection: z.string().openapi({ example: 'JESUS' }),
    language: LanguageSchema,
    languages: z
      .array(z.string())
      .openapi({ description: 'Every code this video is offered in' }),
    parent: ParentSchema,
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
    imageUrl: z.string().nullable(),
    media: MediaSchema,
    hint: z.string().optional(),
    ...childrenFields,
    children: z
      .array(ChildSchema)
      .openapi({ description: 'First 20 children offered in this language' }),
    childrenNextCursor: z.string().nullable().openapi({
      description: 'Pass as cursor to /videos/{id}/children for the rest'
    }),
    untranslated: z.array(z.string()).openapi({
      description:
        'Optional fields with no translation in this language. They are null or empty, never another language.'
    }),
    terms: z.object({ attribution: z.string(), url: z.string() })
  })
  .openapi('Video')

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
      schema: z.object({ languages: z.array(LanguageSchema) })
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
          schema: z.object({
            language: LanguageSchema,
            query: z.string(),
            total: z.number(),
            results: z.array(SearchResultSchema),
            nextCursor: z.string().nullable()
          })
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
          schema: z.object({
            id: z.string(),
            language: LanguageSchema,
            ...childrenFields,
            children: z.array(ChildSchema),
            nextCursor: z.string().nullable()
          })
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

for (const route of [
  searchRoute,
  videoRoute,
  childrenRoute,
  videoLanguagesRoute,
  languagesRoute
]) {
  operationIds.set(
    `/agents/v1${route.path.replace(/{(\w+)}/g, ':$1')}`,
    route.operationId
  )
}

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

const openApiConfig = {
  openapi: '3.0.0',
  info: {
    version: '1.0.0',
    title: 'Arclight for agents',
    description: `Search, then get. Optional header x-api-key: ${DEMO_API_KEY} (60/min per IP); without a key 10/min per IP.`
  },
  servers: [{ url: '/' }]
}

app.doc('/openapi.json', openApiConfig)

let llmsTxt: string | undefined

app.get('/llms.txt', (c) => {
  llmsTxt ??= buildLlmsTxt(app.getOpenAPIDocument(openApiConfig), {
    demoApiKey: DEMO_API_KEY
  })
  c.header('Cache-Control', 'public, max-age=300')
  return c.text(llmsTxt, 200, { 'Content-Type': 'text/plain; charset=utf-8' })
})

app.get('/docs', swaggerUI({ url: '/agents/v1/openapi.json' }))

export const GET = handle(app)
export const OPTIONS = handle(app)
