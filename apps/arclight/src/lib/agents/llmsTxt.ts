import { TERMS } from './service'

interface LlmsTxtOperation {
  operationId?: string
  summary?: string
}

const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace'
] as const

type HttpMethod = (typeof HTTP_METHODS)[number]

export interface LlmsTxtDocument {
  paths?: Record<string, Partial<Record<HttpMethod, LlmsTxtOperation>>>
}

export interface LlmsTxtOptions {
  demoApiKey: string
  demoLimit: number
  anonymousLimit: number
}

export const LLMS_TXT_PATH = '/agents/v1/llms.txt'

function preamble({
  demoApiKey,
  demoLimit,
  anonymousLimit
}: LlmsTxtOptions): string {
  return `# Arclight for agents

> A small JSON API to search the JESUS film, Magdalena and the LUMO gospels and get each video, with an embeddable player, in exactly one language.

## Notes for agents

- Languages are BCP-47 codes such as \`en\`, \`es\` or \`fr\`. Omit \`language\` and you get English (\`en\`).
- The API never falls back to another language. A 404 with \`"error": "not_offered"\` lists the codes to retry with in \`languages\` and says why in \`reason\`: \`not_in_v1\` (a catalog language v1 does not offer yet), \`unknown_language\` or \`video_not_in_language\`. \`reason\` is absent when the catalog could not be checked.
- \`/languages\` is every language search accepts. One video may be offered in fewer: its \`languages\` field and \`/videos/{id}/languages\` list them.
- Search results and children with \`"playable": false\` are collections: they have no video of their own, so play their children. A search with no results carries a \`hint\` saying why.
- An API key is optional. Send \`x-api-key: ${demoApiKey}\` for ${demoLimit} requests/min per IP; without a key the limit is ${anonymousLimit}/min. Unknown keys get a 401.
- Every rate-limited response carries \`RateLimit-Limit\`, \`RateLimit-Remaining\`, \`RateLimit-Reset\` and \`RateLimit-Policy\` headers. A 429 also sends \`Retry-After\` in seconds.
- Attribution is required wherever you show a video: "${TERMS.attribution}". See the [terms of use](${TERMS.url}).

## Start here

- [Search videos](/agents/v1/search?q=jesus&language=en): match words against titles in one language
- [Get one video in Spanish](/agents/v1/videos/1_jf-0-0?language=es): embed, files and translated text
- [Page its children](/agents/v1/videos/1_jf-0-0/children?language=es&limit=20): pass \`nextCursor\` as \`cursor\` for the next page

\`media.embed.html\` in a video is a responsive iframe that can be pasted into a page as-is. The \`refId\` in \`media.embed.url\` names the rendition in that language, so it differs from the video id; use the URL as given.
`
}

const REFERENCE = `## Reference

- [OpenAPI document](/agents/v1/openapi.json)
- [Interactive docs](/agents/v1/docs)
`

export interface ListedOperation {
  operationId: string
  method: Uppercase<HttpMethod>
  path: string
  summary?: string
}

export function listOperations(document: LlmsTxtDocument): ListedOperation[] {
  return Object.entries(document.paths ?? {}).flatMap(([path, pathItem]) =>
    HTTP_METHODS.flatMap((method) => {
      const operation = pathItem[method]
      if (operation?.operationId == null) return []
      return [
        {
          operationId: operation.operationId,
          method: method.toUpperCase() as Uppercase<HttpMethod>,
          path,
          ...(operation.summary != null ? { summary: operation.summary } : {})
        }
      ]
    })
  )
}

function endpointLines(document: LlmsTxtDocument): string[] {
  return listOperations(document).map(
    ({ operationId, method, path, summary }) =>
      `- \`${operationId}\` ${method} \`${path}\`${summary != null ? `: ${summary}` : ''}`
  )
}

export function buildLlmsTxt(
  document: LlmsTxtDocument,
  options: LlmsTxtOptions
): string {
  return [
    preamble(options),
    ['## Endpoints', '', ...endpointLines(document), ''].join('\n'),
    REFERENCE
  ].join('\n')
}
