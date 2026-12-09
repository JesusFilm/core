import { getStaticProps } from '../../../pages/[hostname]'
import { nothingPublished, routeContext } from '../campaignTestHelpers'

vi.mock('../../../src/libs/getCampaignPublic', () => ({
  apolloCampaignReader: () => nothingPublished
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

const HOSTNAME = 'my.example.org'

const journey = {
  id: 'journeyId',
  slug: 'my-journey'
}

describe('custom domain / with a single journey', () => {
  beforeEach(() => {
    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ data: { journeys: [journey] } })
  })

  it('redirects to the canonical journey route', async () => {
    const result = await getStaticProps(routeContext({ hostname: HOSTNAME }))

    expect(result).toEqual({
      props: { journeyRedirect: `/${journey.slug}` },
      revalidate: 60
    })
    expect(mockQuery).toHaveBeenCalledTimes(1)
  })
})
