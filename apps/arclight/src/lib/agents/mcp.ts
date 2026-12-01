import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'

import { AgentsError, getMedia, listLanguages } from './service'

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

async function run(action: () => Promise<unknown>): Promise<ToolResult> {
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
  const server = new McpServer({ name: 'arclight', version: '0.1.0' })

  server.registerTool(
    'get_media',
    {
      title: 'Get media in a language',
      description:
        'Video files (HLS, MP4 downloads, share link) and metadata (title, description, snippet, study questions, Bible citations) for one Arclight media in exactly one language. Never falls back to English. If the language is not supported the error lists supportedLanguages.',
      inputSchema: {
        mediaId: z.string().describe('Arclight media id, e.g. 1_jf6102-0-0'),
        language: z.string().describe('BCP-47 code, e.g. es')
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ mediaId, language }) => run(() => getMedia(mediaId, language))
  )

  server.registerTool(
    'list_languages',
    {
      title: 'List supported languages',
      description:
        'BCP-47 codes in which this media has both video and translated title and description.',
      inputSchema: {
        mediaId: z.string().describe('Arclight media id, e.g. 1_jf6102-0-0')
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ mediaId }) =>
      run(async () => ({ mediaId, languages: await listLanguages(mediaId) }))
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
