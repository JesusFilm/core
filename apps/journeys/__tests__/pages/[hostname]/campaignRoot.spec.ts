import { render } from '@testing-library/react'
import { GetStaticPropsContext } from 'next'
import { createElement } from 'react'

import { campaignPublic, eurRegion } from '@core/journeys/ui/Campaign/testData'

import { CampaignPageKind } from '../../../__generated__/globalTypes'
import HostRootPage, {
  getStaticProps as getHostRootStaticProps
} from '../../../pages/[hostname]'
import { getStaticProps as getHostSlugStaticProps } from '../../../pages/[hostname]/[journeySlug]'
import { getStaticProps as getLangHostRootStaticProps } from '../../../pages/[hostname]/_lang/[lang]'
import LangHostSlugPage, {
  getStaticProps as getLangHostSlugStaticProps
} from '../../../pages/[hostname]/_lang/[lang]/[journeySlug]'
import type { CampaignReader } from '../../../src/libs/resolveCampaignPage/resolveCampaignPage'
import {
  french,
  nothingPublished,
  publishedAt,
  routeContext
} from '../campaignTestHelpers'

const mockRead = vi.fn<CampaignReader>()
vi.mock('../../../src/libs/getCampaignPublic', () => ({
  apolloCampaignReader: () => mockRead
}))

const mockQuery = vi.fn()
vi.mock('../../../src/libs/apolloClient', () => ({
  createApolloClient: () => ({ query: mockQuery })
}))

vi.mock('../../../src/libs/getFlags', () => ({
  getFlags: vi.fn().mockResolvedValue({})
}))

vi.mock('next-i18next/pages/serverSideTranslations', () => ({
  serverSideTranslations: vi.fn().mockResolvedValue({ _nextI18Next: {} })
}))

const HOSTNAME = 'christmas.example.org'

function context<Params extends Record<string, string>>(
  params: Params
): GetStaticPropsContext<{ hostname: string } & Params> {
  return routeContext({ hostname: HOSTNAME, ...params })
}

function journeyRow(slug: string): {
  id: string
  slug: string
  language: { bcp47: string }
} {
  return { id: `${slug}Id`, slug, language: { bcp47: 'en' } }
}

// The resolver spec covers the reads; these pin each route's binding and
// what a custom domain serves once the resolver answers not a campaign.
describe('custom domain', () => {
  beforeEach(() => {
    mockRead.mockReset()
    mockQuery.mockReset()
    mockRead.mockImplementation(publishedAt({ hostname: HOSTNAME }))
  })

  describe('with a published campaign', () => {
    it('serves its landing page on /, regenerated every 60 s', async () => {
      expect(await getHostRootStaticProps(context({}))).toEqual({
        props: {
          flags: {},
          _nextI18Next: {},
          kind: 'page',
          campaign: campaignPublic,
          pageKind: CampaignPageKind.landing,
          region: null
        },
        revalidate: 60
      })
      expect(mockQuery).not.toHaveBeenCalled()
    })

    it('serves a region on /<segment> before any journey', async () => {
      expect(
        await getHostSlugStaticProps(context({ journeySlug: eurRegion.slug }))
      ).toEqual({
        props: expect.objectContaining({
          kind: 'page',
          pageKind: CampaignPageKind.regionTemplate,
          region: eurRegion
        }),
        revalidate: 60
      })
      expect(mockQuery).not.toHaveBeenCalled()
    })

    it('serves the landing page in the Page Language on /_lang/<tag>', async () => {
      expect(await getLangHostRootStaticProps(context({ lang: 'fr' }))).toEqual(
        {
          props: expect.objectContaining({ kind: 'page', campaign: french }),
          revalidate: 60
        }
      )
    })

    it('keeps a Campaign region in its requested Page Language', async () => {
      expect(
        await getLangHostSlugStaticProps(
          context({ lang: 'fr', journeySlug: eurRegion.slug })
        )
      ).toEqual({
        props: expect.objectContaining({
          kind: 'page',
          campaign: french,
          pageKind: CampaignPageKind.regionTemplate,
          region: eurRegion
        }),
        revalidate: 60
      })
      expect(mockQuery).not.toHaveBeenCalled()
    })

    it('sends a tag that is not a campaign language to the plain region', async () => {
      expect(
        await getLangHostSlugStaticProps(
          context({ lang: 'de', journeySlug: eurRegion.slug })
        )
      ).toEqual({
        props: expect.objectContaining({
          kind: 'languageFallback',
          destination: `/${eurRegion.slug}`,
          campaignId: campaignPublic.id
        }),
        revalidate: 60
      })
    })
  })

  describe('a journey on ?lang=', () => {
    it.each(['es', 'fr', 'zh-Hans-CN'])(
      'redirects the %s alias to the canonical journey cache when the domain has no campaign',
      async (lang) => {
        mockRead.mockImplementation(nothingPublished)
        mockQuery.mockResolvedValue({
          data: { journey: journeyRow('my-journey') }
        })

        expect(
          await getLangHostSlugStaticProps(
            context({ lang, journeySlug: 'my-journey' })
          )
        ).toEqual({
          props: { journeyRedirect: '/my-journey' },
          revalidate: 60
        })
        expect(mockQuery).not.toHaveBeenCalled()
      }
    )

    it('redirects a non-region alias on a Campaign Domain without caching journey content', async () => {
      mockQuery.mockResolvedValue({
        data: { journey: journeyRow('my-journey') }
      })

      expect(
        await getLangHostSlugStaticProps(
          context({ lang: 'fr', journeySlug: 'my-journey' })
        )
      ).toEqual({
        props: { journeyRedirect: '/my-journey' },
        revalidate: 60
      })
      expect(mockRead).toHaveBeenCalledTimes(1)
      expect(mockQuery).not.toHaveBeenCalled()
    })

    it('continues to render the canonical journey cache after the redirect', async () => {
      mockRead.mockImplementation(nothingPublished)
      mockQuery.mockResolvedValueOnce({
        data: { journey: journeyRow('my-journey') }
      })

      expect(
        await getHostSlugStaticProps(context({ journeySlug: 'my-journey' }))
      ).toEqual({
        props: expect.objectContaining({ journey: journeyRow('my-journey') }),
        revalidate: 60
      })
      expect(mockQuery.mock.calls[0][0].variables).toEqual(
        expect.objectContaining({
          id: 'my-journey',
          options: expect.objectContaining({ hostname: HOSTNAME })
        })
      )
    })
  })

  describe('/ with no campaign', () => {
    beforeEach(() => {
      mockRead.mockImplementation(nothingPublished)
    })

    it.each([undefined, 'es', 'fr', 'zh-Hans-CN'])(
      'redirects the single-journey root to its canonical cache with language %s',
      async (lang) => {
        mockQuery.mockResolvedValueOnce({
          data: { journeys: [journeyRow('only')] }
        })

        const result = await (lang == null
          ? getHostRootStaticProps(context({}))
          : getLangHostRootStaticProps(context({ lang })))

        expect(mockQuery.mock.calls[0][0].variables).toEqual({
          options: { hostname: HOSTNAME, journeyCollection: true }
        })
        expect(result).toEqual({
          props: { journeyRedirect: '/only' },
          revalidate: 60
        })
        expect(mockQuery).toHaveBeenCalledTimes(1)
      }
    )

    it('encodes the single journey slug as one local path segment', async () => {
      mockQuery.mockResolvedValueOnce({
        data: { journeys: [journeyRow('path/with?query#fragment')] }
      })

      expect(await getHostRootStaticProps(context({}))).toEqual({
        props: { journeyRedirect: '/path%2Fwith%3Fquery%23fragment' },
        revalidate: 60
      })
    })

    it('serves the collection, on ?lang= too', async () => {
      const journeys = [journeyRow('first'), journeyRow('second')]
      mockQuery.mockResolvedValueOnce({ data: { journeys } })

      expect(await getLangHostRootStaticProps(context({ lang: 'es' }))).toEqual(
        {
          props: expect.objectContaining({ journeys }),
          revalidate: 60
        }
      )
    })

    it('is not found when the domain has no collection', async () => {
      mockQuery.mockResolvedValueOnce({ data: { journeys: null } })

      expect(await getHostRootStaticProps(context({}))).toEqual(
        expect.objectContaining({ notFound: true, revalidate: 1 })
      )
    })
  })
})

describe('ordinary canonical redirects preserve each visitor address', () => {
  const originalLocation = window.location
  const replace = vi.fn()

  beforeEach(() => {
    mockRead.mockImplementation(nothingPublished)
    mockQuery.mockResolvedValue({ data: { journeys: [journeyRow('only')] } })
    replace.mockReset()
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation
    })
  })

  it.each<{
    renderPage: (journeyRedirect: string) => ReturnType<typeof createElement>
    getProps: () =>
      | ReturnType<typeof getHostRootStaticProps>
      | ReturnType<typeof getLangHostSlugStaticProps>
    route: string
    path: string
  }>([
    {
      renderPage: (journeyRedirect: string) =>
        createElement(HostRootPage, { journeyRedirect }),
      getProps: async () => await getHostRootStaticProps(context({})),
      route: '/',
      path: '/'
    },
    {
      renderPage: (journeyRedirect: string) =>
        createElement(HostRootPage, { journeyRedirect }),
      getProps: async () =>
        await getLangHostRootStaticProps(context({ lang: 'es' })),
      route: '/?lang=es',
      path: '/'
    },
    {
      renderPage: (journeyRedirect: string) =>
        createElement(LangHostSlugPage, { journeyRedirect }),
      getProps: async () =>
        await getLangHostSlugStaticProps(
          context({ lang: 'es', journeySlug: 'only' })
        ),
      route: '/only?lang=es',
      path: '/only'
    }
  ])(
    'keeps attribution on $route without caching visitor data',
    async ({ renderPage, getProps, path }) => {
      const result = await getProps()
      expect(result).toHaveProperty('props.journeyRedirect', '/only')
      if (!('props' in result)) throw new Error('Expected redirect page props')
      const props = await result.props
      if (!('journeyRedirect' in props))
        throw new Error('Expected canonical destination')
      for (const [search, expected] of [
        [
          '?lang=es&utm_source=newsletter&utm_campaign=christmas',
          '?utm_source=newsletter&utm_campaign=christmas'
        ],
        [
          '?utm_source=second&tag=a&tag=b&return=%2Fnext%3Fq%3Done&lang=fr&lang=es',
          '?utm_source=second&tag=a&tag=b&return=%2Fnext%3Fq%3Done'
        ],
        ['?lang=es', ''],
        ['', '']
      ]) {
        const location = new URL(
          'https://' + HOSTNAME + path + search + '#step'
        )
        Object.defineProperty(window, 'location', {
          configurable: true,
          value: {
            href: location.href,
            search: location.search,
            hash: location.hash,
            replace
          }
        })
        const view = render(renderPage(props.journeyRedirect))
        expect(replace).toHaveBeenLastCalledWith('/only' + expected + '#step')
        expect(view.container).toBeEmptyDOMElement()
        expect(JSON.stringify(props)).not.toContain('utm_source')
        view.unmount()
      }
    }
  )
})
