import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { AgentsError, agents } from '.'

async function run(action: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await action()
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
  } catch (error) {
    if (!(error instanceof AgentsError)) throw error
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(error.toJSON(), null, 2) }]
    }
  }
}

function createServer(): McpServer {
  const server = new McpServer({ name: 'arclight', version: '1.0.0' })

  server.registerTool(
    'search',
    {
      title: 'Search Jesus films',
      description:
        'Search JESUS, Magdalena and the LUMO gospels (films, collections and their clips) in one language. Every word of query must appear in the title in that language. Omit query to list everything offered in that language. Returns video ids for get.',
      inputSchema: {
        language: z
          .string()
          .optional()
          .describe('BCP-47 code, e.g. es. Defaults to en'),
        query: z.string().optional().describe('Words to find in titles'),
        collection: z
          .string()
          .optional()
          .describe('Limit to one collection: JESUS, Magdalena or LUMO'),
        limit: z.number().int().min(1).max(50).optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ language, query, collection, limit }) =>
      run(() => agents.search({ language, query, collection, limit }))
  )

  server.registerTool(
    'get',
    {
      title: 'Get a film in a language',
      description:
        'One video in exactly one language: media (iframe embed for the Jesus Film player, HLS and MP4 URLs, share link), translated title, description, snippet, study questions and Bible citations, and its first 20 children. Collections have media null; pick a child. Never falls back to another language; an unoffered language returns a not_offered error whose languages lists the codes to retry with. The result also lists every language the video is offered in.',
      inputSchema: {
        id: z.string().describe('Video id from search, e.g. 1_jf6102-0-0'),
        language: z
          .string()
          .optional()
          .describe('BCP-47 code, e.g. es. Defaults to en')
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ id, language }) => run(() => agents.getVideo(id, language))
  )

  server.registerTool(
    'children',
    {
      title: 'List more children of a video',
      description:
        'Pages through the children of a film or collection in one language, after the first 20 that get returns. Children not offered in the language are omitted and counted in omittedChildren.',
      inputSchema: {
        id: z.string().describe('Video id, e.g. 1_jf-0-0'),
        language: z
          .string()
          .optional()
          .describe('BCP-47 code, e.g. es. Defaults to en'),
        cursor: z
          .string()
          .optional()
          .describe('childrenNextCursor from get, or nextCursor from here'),
        limit: z.number().int().min(1).max(50).optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ id, language, cursor, limit }) =>
      run(() => agents.listChildren(id, { language, cursor, limit }))
  )

  return server
}

export async function handleMcp(request: Request): Promise<Response> {
  const server = createServer()
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  await server.connect(transport)
  return transport.handleRequest(request)
}
