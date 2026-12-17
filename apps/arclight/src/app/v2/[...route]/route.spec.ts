// @vitest-environment node
import {
  IncomingMessage,
  Server,
  ServerResponse,
  createServer
} from 'node:http'
import { AddressInfo } from 'node:net'

import {
  NodeNextRequest,
  NodeNextResponse
} from 'next/dist/server/base-http/node'
import { sendResponse } from 'next/dist/server/send-response'

import { GET } from './route'

const { searchSingleIndex } = vi.hoisted(() => ({
  searchSingleIndex: vi.fn()
}))

vi.mock('algoliasearch', () => ({
  algoliasearch: () => ({ searchSingleIndex })
}))

// RSC-only client wiring; the resources route does not use it.
vi.mock('../../../lib/apolloClient', () => ({
  getApolloClient: vi.fn(),
  query: vi.fn()
}))

// Serves the route the way `next start` does: Next copies the handler's
// Response onto the Node response, and drops Content-Encoding when it does.
async function serveThroughNext(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const request = new Request(`http://localhost${req.url}`, {
    headers: { 'accept-encoding': String(req.headers['accept-encoding']) }
  })
  await sendResponse(
    new NodeNextRequest(req),
    new NodeNextResponse(res),
    await GET(request)
  )
}

describe('GET /v2/*', () => {
  let server: Server
  let baseUrl: string

  beforeAll(async () => {
    server = createServer((req, res) => void serveThroughNext(req, res))
    await new Promise<void>((resolve) => server.listen(0, resolve))
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_APP_ID', 'appId')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_SEARCH_API_KEY', 'apiKey')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_VIDEOS', 'videos')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_LANGUAGES', 'languages')
    vi.stubEnv('NEXT_PUBLIC_ALGOLIA_INDEX_COUNTRIES', 'countries')
    searchSingleIndex.mockImplementation(async ({ indexName }) => ({
      hits:
        indexName === 'countries'
          ? [{ objectID: 'US', countryId: 'US', names: [] }]
          : []
    }))
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(['gzip', 'gzip, deflate, br', 'identity'])(
    'serves readable search results when the client accepts %s',
    async (acceptEncoding) => {
      const response = await fetch(
        `${baseUrl}/v2/resources?term=united&bulk=true`,
        { headers: { 'accept-encoding': acceptEncoding } }
      )

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe(
        'application/json; charset=utf-8'
      )
      await expect(response.json()).resolves.toMatchObject({
        _embedded: { resources: { resourceCount: 1, countryIds: ['US'] } }
      })
    }
  )
})
