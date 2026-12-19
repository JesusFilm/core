import { LLMS_TXT_PATH, LlmsTxtDocument, listOperations } from './llmsTxt'
import { TERMS } from './service'

export const API_ROOT_PATH = '/agents/v1'
export const OPENAPI_PATH = `${API_ROOT_PATH}/openapi.json`
export const DOCS_PATH = `${API_ROOT_PATH}/docs`

export interface ApiIndexOptions {
  demoApiKey: string
  demoLimit: number
  anonymousLimit: number
}

export interface ApiIndex {
  name: string
  description: string
  docs: { llmsTxt: string; openapi: string; interactive: string }
  auth: {
    header: string
    required: false
    demoKey: string
    limits: { withDemoKey: string; withoutKey: string }
  }
  startHere: string
  endpoints: Array<{
    operationId: string
    method: string
    path: string
    summary?: string
  }>
  terms: typeof TERMS
}

export function buildApiIndex(
  document: LlmsTxtDocument,
  { demoApiKey, demoLimit, anonymousLimit }: ApiIndexOptions
): ApiIndex {
  return {
    name: 'Arclight for agents',
    description:
      'Search the JESUS film, Magdalena and the LUMO gospels, then get each video with an embeddable player, in exactly one language. Read llmsTxt first.',
    docs: {
      llmsTxt: LLMS_TXT_PATH,
      openapi: OPENAPI_PATH,
      interactive: DOCS_PATH
    },
    auth: {
      header: 'x-api-key',
      required: false,
      demoKey: demoApiKey,
      limits: {
        withDemoKey: `${demoLimit} requests per minute per IP`,
        withoutKey: `${anonymousLimit} requests per minute per IP`
      }
    },
    startHere: `${API_ROOT_PATH}/search?q=jesus&language=en`,
    endpoints: listOperations(document),
    terms: TERMS
  }
}
