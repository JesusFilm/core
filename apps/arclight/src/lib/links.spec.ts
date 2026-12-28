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

  it('joins lists and leaves out missing values and empty lists', () => {
    expect(
      buildLinkHref('media-components', {
        ids: ['a', 'b'],
        languageIds: [],
        metadataLanguageTags: '',
        subTypes: undefined,
        page: 2
      })
    ).toBe(
      'http://api.arclight.org/v2/media-components?ids=a%2Cb&metadataLanguageTags=&page=2'
    )
  })

  it('adds the distro key, never the caller’s, when distroDownloads is set', () => {
    expect(
      buildLinkHref(
        'media-components/1',
        { platform: 'ios', apiKey: 'abc' },
        { distroDownloads: true }
      )
    ).toBe(
      'http://api.arclight.org/v2/media-components/1?platform=ios&apiKey=607f41540b2ca6.32427244'
    )
    expect(
      buildLinkHref(
        'media-components/1',
        { apiKey: '607f41540b2ca6.32427244' },
        { distroDownloads: false }
      )
    ).toBe('http://api.arclight.org/v2/media-components/1')
  })

  it('leaves no trailing question mark when nothing is left', () => {
    expect(buildLinkHref('taxonomies', { apiKey: 'abc' })).toBe(
      'http://api.arclight.org/v2/taxonomies'
    )
  })
})
