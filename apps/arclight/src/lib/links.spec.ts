// @vitest-environment node
import { buildLinkHref } from './links'

describe('buildLinkHref', () => {
  it('builds an absolute href with the given query', () => {
    expect(
      buildLinkHref('media-languages', { ids: '529,496', page: '2' })
    ).toBe('http://api.arclight.org/v2/media-languages?ids=529%2C496&page=2')
  })

  it.each([
    'apiKey',
    'apikey',
    'api_key',
    'x-api-key',
    'apiSessionId',
    'token'
  ])('drops %s', (param) => {
    expect(buildLinkHref('taxonomies', { [param]: 'abc', page: '1' })).toBe(
      'http://api.arclight.org/v2/taxonomies?page=1'
    )
  })

  it('leaves no trailing question mark when nothing is left', () => {
    expect(buildLinkHref('taxonomies', { apiKey: 'abc' })).toBe(
      'http://api.arclight.org/v2/taxonomies'
    )
  })

  it('drops the same params from an absolute URL and keeps its origin', () => {
    expect(
      buildLinkHref('https://example.com/v2/taxonomies?apiKey=abc&platform=ios')
    ).toBe('https://example.com/v2/taxonomies?platform=ios')
  })
})
