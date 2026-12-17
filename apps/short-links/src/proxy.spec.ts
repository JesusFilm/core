import { NextRequest } from 'next/server'

import { config, proxy } from './proxy'

const matcher = new RegExp(`^${config.matcher[0]}$`)

describe('proxy config.matcher', () => {
  it.each([
    '/api/graphql',
    '/_next/static/chunk.js',
    '/_next/image?url=x',
    '/favicon.ico',
    '/sitemap.xml',
    '/robots.txt'
  ])('skips %s', (path) => {
    expect(matcher.test(path)).toBe(false)
  })

  it.each(['/', '/abc', '/abc/def', '/_next/other'])('matches %s', (path) => {
    expect(matcher.test(path)).toBe(true)
  })
})

describe('proxy', () => {
  it('redirects arc.gt to the Arclight origin', () => {
    const response = proxy(new NextRequest('https://arc.gt/a/b?x=1'))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      'https://api.arclight.org/a/b?x=1'
    )
  })

  it('redirects stg.arc.gt to the stage Arclight origin', () => {
    const response = proxy(new NextRequest('https://stg.arc.gt/a'))
    expect(response.headers.get('location')).toBe(
      'https://core-stage.arclight.org/a'
    )
  })

  it('rewrites other hostnames', () => {
    const response = proxy(new NextRequest('https://short.link/abc'))
    expect(response.headers.get('x-middleware-rewrite')).toContain(
      '/short.link/abc'
    )
  })

  it.each(['constructor', '__proto__', 'hasownproperty'])(
    'rewrites the inherited property name %s as an ordinary hostname',
    (hostname) => {
      const response = proxy(new NextRequest(`https://${hostname}/abc`))
      expect(response.headers.get('x-middleware-rewrite')).toContain(
        `/${hostname}/abc`
      )
    }
  )
})
