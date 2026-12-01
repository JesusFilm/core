import { NextRequest } from 'next/server'

import {
  campaignAbsoluteAddress,
  campaignPagePaths,
  pageLanguageTag,
  withPageLanguage
} from '@core/journeys/ui/Campaign/libs/campaignAddress'

import proxy from './proxy'

describe('journeys proxy', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  function buildRequest(host: string, path = '/'): NextRequest {
    const url = new URL(path, `http://${host}`)
    const request = new Request(url.toString(), {
      headers: new Headers({ host })
    })
    return new NextRequest(request)
  }

  it('rewrites root domain requests to /home', async () => {
    process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'localhost:4100'
    const result = await proxy(buildRequest('localhost:4100', '/'))

    expect(result?.headers.get('x-middleware-rewrite')).toBe(
      'http://localhost:4100/home'
    )
  })

  it('rewrites non-root-domain requests to /[hostname][path]', async () => {
    process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'localhost:4100'
    const result = await proxy(
      buildRequest('custom.example.com', '/my-journey')
    )

    expect(result?.headers.get('x-middleware-rewrite')).toBe(
      'http://custom.example.com/custom.example.com/my-journey'
    )
  })

  it.each(['/', '/?ref=shared'])(
    'rewrites a custom-domain root %s without an internal trailing-slash redirect',
    async (path) => {
      const result = await proxy(buildRequest('custom.example.com', path))

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        `http://custom.example.com/custom.example.com${path.slice(1)}`
      )
    }
  )

  describe('Vercel preview deployment', () => {
    it('treats deployment-suffix hosts as the root domain', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      process.env.NEXT_PUBLIC_VERCEL_DEPLOYMENT_SUFFIX = '-jesusfilm.vercel.app'
      const result = await proxy(
        buildRequest('preview-abc-jesusfilm.vercel.app', '/')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://preview-abc-jesusfilm.vercel.app/home'
      )
    })
  })

  describe('dev hostname (NEXT_PUBLIC_DEV_HOSTS)', () => {
    const DEV_HOSTS_JSON = JSON.stringify({
      siyang: 'tailscale-dev-siyang.taila2a609.ts.net',
      mike: 'tailscale-dev-mike.taila2a609.ts.net'
    })

    beforeEach(() => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'localhost:4100'
      process.env.NEXT_PUBLIC_DEV_HOSTS = DEV_HOSTS_JSON
    })

    it('rewrites a host listed in NEXT_PUBLIC_DEV_HOSTS to /home', async () => {
      const result = await proxy(
        buildRequest('tailscale-dev-siyang.taila2a609.ts.net', '/')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-siyang.taila2a609.ts.net/home'
      )
    })

    it('rewrites a port-bearing dev host to /home (browsers send Host: <fqdn>:<port>)', async () => {
      // The Host header from a real browser includes the port the dev server
      // listens on (4100). The Doppler `DEV_HOSTS` list stores bare FQDNs.
      // proxy.ts must strip the port before consulting `isDevHost`, otherwise
      // the lookup misses and the request falls through to the catch-all
      // `/[hostname]/[slug]` route — the bug Ed flagged on r3231489594.
      const result = await proxy(
        buildRequest('tailscale-dev-siyang.taila2a609.ts.net:4100', '/')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-siyang.taila2a609.ts.net:4100/home'
      )
    })

    it('preserves path and query when rewriting to /home', async () => {
      const result = await proxy(
        buildRequest(
          'tailscale-dev-mike.taila2a609.ts.net',
          '/dashboard?ref=phone'
        )
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-mike.taila2a609.ts.net/home/dashboard?ref=phone'
      )
    })

    it('does NOT short-circuit hosts not in NEXT_PUBLIC_DEV_HOSTS', async () => {
      const result = await proxy(buildRequest('tailscaleother.com', '/foo'))

      // Not listed → falls through to /[hostname][path]
      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscaleother.com/tailscaleother.com/foo'
      )
    })

    it('does NOT short-circuit spoofed hosts not in NEXT_PUBLIC_DEV_HOSTS', async () => {
      const result = await proxy(
        buildRequest('tailscale-evil.attacker.com:4100', '/foo')
      )

      // Not in the allow-list → falls through to /[hostname][path], not /home
      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-evil.attacker.com:4100/tailscale-evil.attacker.com:4100/foo'
      )
    })
  })

  describe('dev hostname (gating)', () => {
    it('does NOT short-circuit when NEXT_PUBLIC_DEV_HOSTS is unset', async () => {
      delete process.env.NEXT_PUBLIC_DEV_HOSTS
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('tailscale-dev-siyang.taila2a609.ts.net', '/')
      )

      // Absence of the secret IS the gate — falls through to /[hostname][path]
      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-siyang.taila2a609.ts.net/tailscale-dev-siyang.taila2a609.ts.net'
      )
    })

    it('does NOT short-circuit when NEXT_PUBLIC_DEV_HOSTS is empty', async () => {
      process.env.NEXT_PUBLIC_DEV_HOSTS = ''
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('tailscale-dev-siyang.taila2a609.ts.net', '/')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-siyang.taila2a609.ts.net/tailscale-dev-siyang.taila2a609.ts.net'
      )
    })

    it('does NOT short-circuit when NEXT_PUBLIC_DEV_HOSTS is malformed JSON', async () => {
      process.env.NEXT_PUBLIC_DEV_HOSTS = '{not valid json'
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('tailscale-dev-siyang.taila2a609.ts.net', '/')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-siyang.taila2a609.ts.net/tailscale-dev-siyang.taila2a609.ts.net'
      )
    })
  })

  it('returns undefined for /plausible paths', async () => {
    const result = await proxy(
      buildRequest('localhost:4100', '/plausible/script.js')
    )

    expect(result).toBeUndefined()
  })

  describe('template-gallery short-circuit', () => {
    it('rewrites /template-gallery/<slug> to /home/template-gallery/<slug> regardless of host', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      // Use a host that is neither the root domain nor in DEV_HOSTS —
      // the short-circuit must still kick in.
      const result = await proxy(
        buildRequest('custom.example.com', '/template-gallery/my-collection')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/home/template-gallery/my-collection'
      )
    })

    it('preserves the query string on the rewrite', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest(
          'your.nextstep.is',
          '/template-gallery/my-collection?utm=email'
        )
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/template-gallery/my-collection?utm=email'
      )
    })

    it('does NOT short-circuit hosts that only share the prefix (e.g. /template-gallery-foo)', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('custom.example.com', '/template-gallery-foo')
      )

      // The startsWith match requires the trailing slash so adjacent
      // paths fall through to the catch-all.
      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/template-gallery-foo'
      )
    })
  })

  describe('campaign short-circuit', () => {
    it('rewrites /campaign/<slug> to /home/campaign/<slug> on the root domain', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('your.nextstep.is', '/campaign/christmas-2026')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/campaign/christmas-2026'
      )
    })

    it('leaves /campaign/<slug> on a custom domain to the hostname routes, so a Campaign Domain serves no other campaign', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('custom.example.com', '/campaign/christmas-2026')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/campaign/christmas-2026'
      )
    })

    it('leaves a region page on a custom domain to the hostname routes', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('custom.example.com', '/campaign/christmas-2026/eur')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/campaign/christmas-2026/eur'
      )
    })

    it('rewrites /campaign/<slug> on a Vercel preview deployment', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      process.env.NEXT_PUBLIC_VERCEL_DEPLOYMENT_SUFFIX = '-jesusfilm.vercel.app'
      const result = await proxy(
        buildRequest(
          'preview-abc-jesusfilm.vercel.app',
          '/campaign/christmas-2026'
        )
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://preview-abc-jesusfilm.vercel.app/home/campaign/christmas-2026'
      )
    })

    it('rewrites a region page with its query string on the root domain', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('your.nextstep.is', '/campaign/christmas-2026/eur?ref=qr')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/campaign/christmas-2026/eur?ref=qr'
      )
    })

    it('rewrites /campaign/<slug> on a dev host', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      process.env.NEXT_PUBLIC_DEV_HOSTS = JSON.stringify({
        x: 'tailscale-dev-x'
      })
      const result = await proxy(
        buildRequest('tailscale-dev-x:4100', '/campaign/christmas-2026')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://tailscale-dev-x:4100/home/campaign/christmas-2026'
      )
    })

    it('does NOT short-circuit paths that only share the prefix (e.g. /campaign-foo)', async () => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
      const result = await proxy(
        buildRequest('custom.example.com', '/campaign-foo')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/campaign-foo'
      )
    })
  })

  describe('campaign Page Language (?lang)', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
    })

    it('rewrites a landing page with ?lang into its language path', async () => {
      const result = await proxy(
        buildRequest('your.nextstep.is', '/campaign/christmas-2026?lang=fr')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/campaign/christmas-2026/_lang/fr?lang=fr'
      )
    })

    it('rewrites a region page with ?lang, lower-casing the tag', async () => {
      const result = await proxy(
        buildRequest(
          'your.nextstep.is',
          '/campaign/christmas-2026/eur?lang=zh-Hans-CN'
        )
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/campaign/christmas-2026/_lang/zh-hans-cn/eur?lang=zh-Hans-CN'
      )
    })

    it('leaves /campaign/<slug> with ?lang on a custom domain to the hostname routes', async () => {
      const result = await proxy(
        buildRequest('custom.example.com', '/campaign/christmas-2026?lang=fr')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/campaign/christmas-2026?lang=fr'
      )
    })

    it('serves the plain page for a lang value that is not a language tag', async () => {
      const result = await proxy(
        buildRequest('your.nextstep.is', '/campaign/christmas-2026?lang=a/../b')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/campaign/christmas-2026?lang=a%2F..%2Fb'
      )
    })

    it('rewrites a custom domain landing page with ?lang', async () => {
      const result = await proxy(
        buildRequest('custom.example.com', '/?lang=es')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/_lang/es?lang=es'
      )
    })

    it('rewrites a custom domain segment with ?lang', async () => {
      const result = await proxy(
        buildRequest('custom.example.com', '/eur?lang=es')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/_lang/es/eur?lang=es'
      )
    })

    it('leaves deeper custom domain paths alone', async () => {
      const result = await proxy(
        buildRequest('custom.example.com', '/journey/card-2?lang=es')
      )

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/journey/card-2?lang=es'
      )
    })

    it('leaves a ?lang= link deeper than one segment on a custom domain to the catch-all', async () => {
      const aboutChat = await proxy(
        buildRequest('custom.example.com', '/legal/about-chat?lang=es')
      )
      const embed = await proxy(
        buildRequest('custom.example.com', '/embed/my-journey?lang=es')
      )

      expect(aboutChat?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/legal/about-chat?lang=es'
      )
      expect(embed?.headers.get('x-middleware-rewrite')).toBe(
        'http://custom.example.com/custom.example.com/embed/my-journey?lang=es'
      )
    })

    it('leaves the root domain outside /campaign alone', async () => {
      const result = await proxy(buildRequest('your.nextstep.is', '/?lang=es'))

      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        'http://your.nextstep.is/home/?lang=es'
      )
    })
  })

  describe('public _lang paths', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
    })

    it.each([
      ['a custom domain', 'custom.example.com', '/_lang/fr/my-journey'],
      [
        'the root domain',
        'your.nextstep.is',
        '/campaign/christmas-2026/_lang/fr'
      ]
    ])('answers not found on %s', async (_name, host, path) => {
      const result = await proxy(buildRequest(host, path))

      expect(result?.status).toBe(404)
      expect(result?.headers.get('x-middleware-rewrite')).toBe(
        `http://${host}/404`
      )
    })
  })

  describe('campaign round trip', () => {
    const ROOT_ORIGIN = 'https://your.nextstep.is'
    const slug = 'outreach'
    const domainName = 'outreach.example.org'
    const regionSlugs = ['eur', 'afr']
    const bcp47s = ['en', 'zh-Hans-CN']

    beforeEach(() => {
      process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'your.nextstep.is'
    })

    // The page path the proxy rewrites a public address to. Next.js serves
    // `/<hostname>/` and `/<hostname>` from the same page, so a trailing
    // slash is dropped.
    async function pagePathOf(address: string): Promise<string> {
      const url = new URL(address)
      const result = await proxy(
        buildRequest(url.host, `${url.pathname}${url.search}`)
      )
      const rewrite = result?.headers.get('x-middleware-rewrite') ?? ''
      return new URL(rewrite).pathname.replace(/(.)\/$/, '$1')
    }

    it('rewrites the public address of every page campaignPagePaths lists to that page path', async () => {
      const addresses = [
        { slug, domainName: null },
        { slug, domainName }
      ].flatMap((input) =>
        [undefined, ...regionSlugs].flatMap((regionSlug) => {
          const address = campaignAbsoluteAddress(
            input,
            { rootOrigin: ROOT_ORIGIN },
            regionSlug
          )
          return [
            address,
            ...bcp47s.map((bcp47) => withPageLanguage(address, bcp47))
          ]
        })
      )
      const pagePaths = campaignPagePaths({
        slug,
        regions: regionSlugs.map((regionSlug) => ({ slug: regionSlug })),
        hostnames: [domainName],
        languageTags: bcp47s.map((bcp47) => pageLanguageTag(bcp47) ?? '')
      })

      const rewritten = await Promise.all(addresses.map(pagePathOf))

      expect(rewritten).toHaveLength(pagePaths.length)
      expect([...rewritten].sort()).toEqual([...pagePaths].sort())
    })
  })
})
