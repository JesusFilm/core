import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import type { AgentsService } from './service'

import { AgentsError, agents } from '.'

const MAX_BODY_BYTES = 64 * 1024

function textResult(value: unknown, isError = false): CallToolResult {
  return {
    ...(isError ? { isError } : {}),
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  }
}

async function run(action: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return textResult(await action())
  } catch (error) {
    if (error instanceof AgentsError) return textResult(error.toJSON(), true)
    console.error(error)
    return textResult(
      { error: 'internal_error', message: 'Something went wrong' },
      true
    )
  }
}

const language = z
  .string()
  .optional()
  .describe('BCP-47 code, e.g. es. Defaults to en')

const limit = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe('Page size, 20 by default')

const annotations = { readOnlyHint: true, openWorldHint: false }

function createServer(service: AgentsService): McpServer {
  const server = new McpServer({ name: 'arclight', version: '1.0.0' })

  server.registerTool(
    'search',
    {
      title: 'Search Jesus films',
      description:
        'Search JESUS, Magdalena and the LUMO gospels (films, collections and their clips) in one language. Every word of query must appear in the title in that language. Omit query to list everything offered in that language. Returns video ids for get.',
      inputSchema: {
        language,
        query: z.string().optional().describe('Words to find in titles'),
        collection: z
          .string()
          .optional()
          .describe('Limit to one collection: JESUS, Magdalena or LUMO'),
        limit,
        cursor: z
          .string()
          .optional()
          .describe('nextCursor from the previous page')
      },
      annotations
    },
    async (input) => run(() => service.search(input))
  )

  server.registerTool(
    'get',
    {
      title: 'Get a film in a language',
      description:
        'One video in exactly one language: media (iframe embed for the Jesus Film player, HLS and MP4 URLs, share link), translated title, description, snippet, study questions and Bible citations, and its first 20 children. Collections have media null; pick a child. Never falls back to another language; an unoffered language returns a not_offered error whose languages lists the codes to retry with. The result also lists every language the video is offered in.',
      inputSchema: {
        id: z.string().describe('Video id from search, e.g. 1_jf6102-0-0'),
        language
      },
      annotations
    },
    async ({ id, language }) => run(() => service.getVideo(id, language))
  )

  server.registerTool(
    'children',
    {
      title: 'List more children of a video',
      description:
        'Pages through the children of a film or collection in one language, after the first 20 that get returns. Children not offered in the language are omitted and counted in omittedChildren.',
      inputSchema: {
        id: z.string().describe('Video id, e.g. 1_jf-0-0'),
        language,
        cursor: z
          .string()
          .optional()
          .describe('childrenNextCursor from get, or nextCursor from here'),
        limit
      },
      annotations
    },
    async ({ id, ...input }) => run(() => service.listChildren(id, input))
  )

  return server
}

function protocolError(status: number, message: string): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32600, message }, id: null },
    { status }
  )
}

export async function handleMcp(
  request: Request,
  service: AgentsService = agents
): Promise<Response> {
  const body = await readRequestBody(request, MAX_BODY_BYTES)
  if (body.tooLarge) return protocolError(413, 'Request body too large')
  if (body.text.trimStart().startsWith('[')) {
    return protocolError(400, 'Batch requests are not supported')
  }

  const server = createServer(service)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  await server.connect(transport)
  return transport.handleRequest(
    new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: body.text
    })
  )
}
