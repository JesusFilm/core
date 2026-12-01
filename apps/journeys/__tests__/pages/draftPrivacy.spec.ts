import { JourneyStatus } from '../../__generated__/globalTypes'
import { getStaticProps as hosted } from '../../pages/[hostname]/[journeySlug]'
import { getStaticProps as hostedStep } from '../../pages/[hostname]/[journeySlug]/[stepSlug]'
import { getStaticProps as hostedLanguage } from '../../pages/[hostname]/_lang/[lang]/[journeySlug]'
import { getStaticProps as hostedEmbed } from '../../pages/[hostname]/embed/[journeySlug]'
import { getStaticProps as home } from '../../pages/home/[journeySlug]'
import { getStaticProps as homeStep } from '../../pages/home/[journeySlug]/[stepSlug]'
import { getStaticProps as homeEmbed } from '../../pages/home/embed/[journeySlug]'

import { nothingPublished, routeContext } from './campaignTestHelpers'

const query = vi.fn()
vi.mock('../../src/libs/apolloClient', () => ({
  createApolloClient: () => ({ query })
}))
vi.mock('../../src/libs/getCampaignPublic', () => ({
  apolloCampaignReader: () => nothingPublished
}))
vi.mock('../../src/libs/getFlags', () => ({
  getFlags: () => Promise.resolve({})
}))
vi.mock('next-i18next/pages/serverSideTranslations', () => ({
  serverSideTranslations: () => Promise.resolve({ _nextI18Next: {} })
}))

describe('public journey page data', () => {
  beforeEach(() => {
    query.mockReset()
    // Even a stale or misconfigured upstream must not populate the public ISR cache.
    query.mockResolvedValue({
      data: {
        journey: {
          status: JourneyStatus.draft,
          title: 'PRIVATE PAGE SENTINEL',
          slug: 'private',
          language: { bcp47: 'en' },
          website: true,
          blocks: [{ __typename: 'StepBlock', id: 'step', slug: 'step' }]
        }
      }
    })
  })

  it.each([
    home,
    homeStep,
    homeEmbed,
    hosted,
    hostedStep,
    hostedEmbed
  ])(
    'does not serialize draft content into public HTML or page data',
    async (getProps) => {
      const result = await getProps(
        routeContext({
          hostname: 'example.org',
          journeySlug: 'private',
          stepSlug: 'step'
        })
      )
      expect(result).toHaveProperty('notFound', true)
      expect(JSON.stringify(result)).not.toContain('PRIVATE PAGE SENTINEL')
    }
  )

  it('redirects a language alias without private data and denies its canonical draft page', async () => {
    const params = { hostname: 'example.org', journeySlug: 'private' }
    const result = await hostedLanguage(
      routeContext({ ...params, lang: 'es' })
    )
    expect(result).toEqual({
      redirect: { destination: '/private', permanent: false },
      revalidate: 60
    })
    expect(query).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('PRIVATE PAGE SENTINEL')

    const canonical = await hosted(routeContext(params))
    expect(canonical).toHaveProperty('notFound', true)
    expect(JSON.stringify(canonical)).not.toContain('PRIVATE PAGE SENTINEL')
  })
})
