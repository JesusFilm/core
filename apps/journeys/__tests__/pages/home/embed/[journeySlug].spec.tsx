import { JourneyStatus } from '../../../../__generated__/globalTypes'
import { getStaticProps } from '../../../../pages/home/embed/[journeySlug]'

const mockQuery = vi.fn()
vi.mock('../../../../src/libs/apolloClient', () => ({
  createApolloClient: () => ({ query: mockQuery })
}))

vi.mock('next-i18next/pages/serverSideTranslations', () => ({
  serverSideTranslations: vi.fn().mockResolvedValue({ _nextI18Next: {} })
}))

vi.mock('../../../../src/libs/getFlags', () => ({
  getFlags: vi.fn().mockResolvedValue({})
}))

vi.mock('../../../../src/components/JourneyPageWrapper', () => ({
  JourneyPageWrapper: () => null
}))

vi.mock('../../../../src/components/EmbeddedPreview', () => ({
  EmbeddedPreview: () => null
}))

const context = { params: { journeySlug: 'my-journey' }, locale: 'en' }

describe('root domain /embed/<journeySlug> getStaticProps', () => {
  beforeEach(() => {
    mockQuery.mockReset()
  })

  it('revalidates a not-found journey after one second', async () => {
    mockQuery.mockRejectedValueOnce(new Error('journey not found'))

    await expect(getStaticProps(context)).resolves.toMatchObject({
      notFound: true,
      revalidate: 1
    })
  })

  it('returns a published journey with a sixty-second revalidation interval', async () => {
    const journey = {
      id: 'journeyId',
      slug: 'my-journey',
      status: JourneyStatus.published,
      language: { bcp47: 'en' }
    }
    mockQuery.mockResolvedValueOnce({ data: { journey } })

    await expect(getStaticProps(context)).resolves.toMatchObject({
      props: { journey, locale: 'en', rtl: false },
      revalidate: 60
    })
  })

  it('rethrows unrelated query errors', async () => {
    const error = new Error('gateway unavailable')
    mockQuery.mockRejectedValueOnce(error)

    await expect(getStaticProps(context)).rejects.toBe(error)
  })
})
