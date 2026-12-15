import { buildApiIndex } from './apiIndex'

const OPTIONS = { demoApiKey: 'demo', demoLimit: 60, anonymousLimit: 10 }

describe('buildApiIndex', () => {
  it('points at every doc and names the optional demo key and its limits', () => {
    const index = buildApiIndex({ paths: {} }, OPTIONS)
    expect(index.docs).toEqual({
      llmsTxt: '/agents/v1/llms.txt',
      openapi: '/agents/v1/openapi.json',
      interactive: '/agents/v1/docs'
    })
    expect(index.auth).toEqual({
      header: 'x-api-key',
      required: false,
      demoKey: 'demo',
      limits: {
        withDemoKey: '60 requests per minute per IP',
        withoutKey: '10 requests per minute per IP'
      }
    })
  })

  it('lists each operation of the document with its method and path', () => {
    const index = buildApiIndex(
      {
        paths: {
          '/agents/v1/search': {
            get: { operationId: 'searchVideos', summary: 'Search' }
          },
          '/agents/v1/nothing': { get: {} }
        }
      },
      OPTIONS
    )
    expect(index.endpoints).toEqual([
      {
        operationId: 'searchVideos',
        method: 'GET',
        path: '/agents/v1/search',
        summary: 'Search'
      }
    ])
  })
})
