import {
  CallToolResult,
  McpServer,
  createMcpHandler,
  readRequestBody
} from '@modelcontextprotocol/server'
import { z } from 'zod'

import {
  LanguagesSchema,
  SearchResponseSchema,
  VideoChildrenSchema,
  VideoSchema
} from './schemas'
import type { RateLimitResult } from './rateLimit'
import type { AgentsService } from './service'

import { AgentsError, agents } from '.'

const MAX_BODY_BYTES = 64 * 1024

function textContent(value: unknown): CallToolResult['content'] {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

async function toToolResult(
  action: () => Promise<object>
): Promise<CallToolResult> {
  try {
    const value = await action()
    return {
      content: textContent(value),
      structuredContent: { ...value }
    }
  } catch (error) {
    if (error instanceof AgentsError) {
      return { isError: true, content: textContent(error.toJSON()) }
    }
    console.error(error)
    return {
      isError: true,
      content: textContent({
        error: 'internal_error',
        message: 'Something went wrong'
      })
    }
  }
}

const languageSchema = z
  .string()
  .optional()
  .describe('BCP-47 code, e.g. es. Defaults to en. Never falls back')

const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe('Page size, 1 to 50. Defaults to 20')

const videoIdSchema = z
  .string()
  .describe('Video id from videos_search, e.g. 1_jf6102-0-0')

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
}

function createServer(service: AgentsService): McpServer {
  const server = new McpServer(
    { name: 'arclight', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } } }
  )

  server.registerTool(
    'videos_search',
    {
      title: 'Search Jesus films',
      description:
        'Search JESUS, Magdalena and the LUMO gospels (films, collections and their clips) in one language. Every word of query must appear in the title in that language. Omit query to list everything offered in that language. Never falls back to another language; an unoffered language returns not_offered with the codes to retry with. Next, call video_get with a result id.',
      inputSchema: z.object({
        language: languageSchema,
        query: z.string().optional().describe('Words to find in titles'),
        collection: z
          .string()
          .optional()
          .describe('Limit to one collection: JESUS, Magdalena or LUMO'),
        limit: limitSchema,
        cursor: z
          .string()
          .optional()
          .describe('nextCursor from the previous page')
      }),
      outputSchema: SearchResponseSchema,
      annotations
    },
    async (input) => toToolResult(() => service.search(input))
  )

  server.registerTool(
    'video_get',
    {
      title: 'Get a film in a language',
      description:
        'One video in exactly one language: media (iframe embed for the Jesus Film player, HLS and MP4 URLs, share link), translated title, description, snippet, study questions and Bible citations, and its first 20 children. media is null for collections (pick a child) and for videos with no playable stream in that language. Never falls back to another language; an unoffered language returns not_offered with the codes to retry with, and languages_list with this videoId lists them too. If childrenNextCursor is set, call video_children_list.',
      inputSchema: z.object({
        videoId: videoIdSchema,
        language: languageSchema
      }),
      outputSchema: VideoSchema,
      annotations
    },
    async ({ videoId, language }) =>
      toToolResult(() => service.getVideo(videoId, language))
  )

  server.registerTool(
    'video_children_list',
    {
      title: 'List the children of a video',
      description:
        'Pages through the children of a film or collection in one language, after the first 20 that video_get returns. Never falls back to another language: children not offered in it are omitted and counted in omittedChildren. Next, call video_get with a child id.',
      inputSchema: z.object({
        videoId: videoIdSchema,
        language: languageSchema,
        cursor: z
          .string()
          .optional()
          .describe(
            'childrenNextCursor from video_get, or nextCursor from the previous page'
          ),
        limit: limitSchema
      }),
      outputSchema: VideoChildrenSchema,
      annotations
    },
    async ({ videoId, ...input }) =>
      toToolResult(() => service.listChildren(videoId, input))
  )

  server.registerTool(
    'languages_list',
    {
      title: 'List offered languages',
      description:
        'With videoId, the languages that video is offered in; without it, every offered language. Content is never shown in another language than the one asked for, so pick a code here first. Next, call videos_search or video_get with a bcp47 code.',
      inputSchema: z.object({
        videoId: videoIdSchema.optional()
      }),
      outputSchema: LanguagesSchema,
      annotations
    },
    async ({ videoId }) =>
      toToolResult(async () => ({
        languages:
          videoId == null
            ? await service.listLanguages()
            : await service.listVideoLanguages(videoId)
      }))
  )

  return server
}

function protocolError(status: number, message: string): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32600, message }, id: null },
    { status }
  )
}

function messageMethod(text: string): string | undefined {
  try {
    const message: unknown = JSON.parse(text)
    if (typeof message !== 'object' || message == null) return undefined
    const { method } = message as { method?: unknown }
    return typeof method === 'string' ? method : undefined
  } catch {
    return undefined
  }
}

function withHeaders(
  response: Response,
  extra: Record<string, string>
): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Response(response.body, { status: response.status, headers })
}

// Decides, from the JSON-RPC method of a single message, whether it may run.
export type McpRateLimit = (method: string | undefined) => RateLimitResult

export function createMcpEndpoint(
  service: AgentsService = agents
): (request: Request, rateLimit?: McpRateLimit) => Promise<Response> {
  const handler = createMcpHandler(() => createServer(service), {
    legacy: 'stateless',
    responseMode: 'json',
    maxSubscriptions: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    onerror: (error) => console.warn('agents mcp:', error.message)
  })

  return async (request, rateLimit) => {
    const body = await readRequestBody(request, MAX_BODY_BYTES)
    if (body.tooLarge) return protocolError(413, 'Request body too large')
    if (body.text.trimStart().startsWith('[')) {
      return protocolError(400, 'Batch requests are not supported')
    }
    const limit = rateLimit?.(messageMethod(body.text))
    if (limit != null && !limit.ok) {
      return withHeaders(
        Response.json(limit.body, { status: limit.status }),
        limit.headers
      )
    }
    const response = await handler.fetch(
      new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: body.text
      })
    )
    return limit == null ? response : withHeaders(response, limit.headers)
  }
}

export const handleMcp = createMcpEndpoint()
