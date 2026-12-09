import { render, screen } from '@testing-library/react'
import { ReactElement } from 'react'

import HostSlugPage, {
  getStaticProps
} from '../../../pages/[hostname]/[journeySlug]'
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

vi.mock('next/router', () => ({
  useRouter: () => ({ push: vi.fn(), query: {} })
}))

vi.mock('next-seo', async () => await vi.importActual('./nextSeoMock'))

vi.mock('../../../src/components/JourneyPageWrapper', () => ({
  JourneyPageWrapper: ({ children }: { children: ReactElement }) => children
}))

vi.mock('../../../src/components/JourneyRenderer', () => ({
  JourneyRenderer: () => null
}))

const HOSTNAME = 'my.example.org'

const journey = {
  id: 'journeyId',
  slug: 'my-journey',
  seoTitle: 'My Journey',
  seoDescription: null,
  primaryImageBlock: null,
  language: { bcp47: 'en' }
}

describe('custom domain /<journeySlug>', () => {
  beforeEach(() => {
    mockQuery.mockReset()
    mockQuery.mockResolvedValue({ data: { journey } })
  })

  it('renders the custom-domain og:url at the canonical journey route', async () => {
    const result = await getStaticProps(
      routeContext({ hostname: HOSTNAME, journeySlug: journey.slug })
    )
    if (!('props' in result)) throw new Error('expected props')

    expect(mockQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: expect.objectContaining({
          id: journey.slug,
          options: expect.objectContaining({ hostname: HOSTNAME })
        })
      })
    )
    expect(result.props).toHaveProperty('hostname', HOSTNAME)
    expect(result.props).not.toHaveProperty('host')
    render(<HostSlugPage {...result.props} />)

    expect(screen.getByTestId('NextSeoMock')).toHaveAttribute(
      'data-og-url',
      `https://${HOSTNAME}/${journey.slug}`
    )
  })
})
