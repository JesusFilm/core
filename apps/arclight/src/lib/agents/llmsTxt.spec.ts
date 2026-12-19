import { buildLlmsTxt } from './llmsTxt'
import { TERMS } from './service'

const document = {
  paths: {
    '/agents/v1/search': {
      get: { operationId: 'searchVideos', summary: 'Search videos' }
    },
    '/agents/v1/videos/{id}': {
      get: { operationId: 'getVideo', summary: 'Get one video' },
      post: { operationId: 'updateVideo' }
    },
    '/agents/v1/untitled': { get: { summary: 'No operation id' } }
  }
}

const OPTIONS = { demoApiKey: 'demo-key', demoLimit: 120, anonymousLimit: 5 }

describe('buildLlmsTxt', () => {
  const text = buildLlmsTxt(document, OPTIONS)

  it('puts the sections in order', () => {
    const headings = text.split('\n').filter((line) => line.startsWith('#'))
    expect(headings).toEqual([
      '# Arclight for agents',
      '## Notes for agents',
      '## Start here',
      '## Endpoints',
      '## Reference'
    ])
    expect(text.split('\n')[2]).toMatch(/^> /)
  })

  it('lists one line per operation from the document', () => {
    const endpoints = text
      .split('## Endpoints\n\n')[1]
      .split('\n\n')[0]
      .split('\n')
    expect(endpoints).toEqual([
      '- `searchVideos` GET `/agents/v1/search`: Search videos',
      '- `getVideo` GET `/agents/v1/videos/{id}`: Get one video',
      '- `updateVideo` POST `/agents/v1/videos/{id}`'
    ])
  })

  it('names the demo API key to send', () => {
    expect(text).toContain('`x-api-key: demo-key`')
  })

  it('states the rate limits it is given', () => {
    expect(text).toContain(
      'for 120 requests/min per IP; without a key the limit is 5/min.'
    )
  })

  it('requires attribution with the terms link', () => {
    expect(text).toContain(TERMS.attribution)
    expect(text).toContain(`(${TERMS.url})`)
  })

  it('keeps its own links root-relative', () => {
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1])
    expect(links.filter((link) => link !== TERMS.url)).toEqual(
      expect.arrayContaining(['/agents/v1/openapi.json', '/agents/v1/docs'])
    )
    for (const link of links) {
      if (link === TERMS.url) continue
      expect(link.startsWith('/agents/v1/')).toBe(true)
    }
  })

  it('handles a document without paths', () => {
    expect(buildLlmsTxt({}, OPTIONS)).toContain(
      '## Endpoints\n\n\n## Reference'
    )
  })
})
