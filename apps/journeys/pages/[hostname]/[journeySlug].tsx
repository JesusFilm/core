import { GetStaticProps } from 'next'
import dynamic from 'next/dynamic'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { NextSeo } from 'next-seo'
import { ReactElement } from 'react'

import { getJourneyRTL } from '@core/journeys/ui/rtl'
import { GET_JOURNEY } from '@core/journeys/ui/useJourneyQuery'

import {
  GetJourney,
  GetJourneyVariables,
  GetJourney_journey as Journey
} from '../../__generated__/GetJourney'
import { IdType } from '../../__generated__/globalTypes'
import i18nConfig from '../../next-i18next.config'
import {
  JourneyCanonicalRedirect,
  JourneyRedirectProps
} from '../../src/components/JourneyCanonicalRedirect'
import { JourneyPageWrapper } from '../../src/components/JourneyPageWrapper'
import { JourneyRenderer } from '../../src/components/JourneyRenderer'
import { createApolloClient } from '../../src/libs/apolloClient'
import { getFlags } from '../../src/libs/getFlags'
import { isJourneyNotFoundError } from '../../src/libs/isJourneyNotFoundError'
import {
  JOURNEY_STATUS_EXCLUDE_DRAFT,
  requirePublicJourney
} from '../../src/libs/journeyQueryOptions'
import {
  CampaignRouteProps,
  campaignStaticPropsFor,
  getBlockingStaticPaths,
  readCampaignPage
} from '../../src/libs/resolveCampaignPage'

// The campaign branch only renders for a Campaign Domain; journey visitors
// never download it.
const CampaignRoute = dynamic(
  async () =>
    (
      await import(
        /* webpackChunkName: "CampaignRoute" */ '../../src/components/CampaignRoute'
      )
    ).CampaignRoute
)

interface HostedJourneyProps {
  hostname: string
  journey: Journey
  locale: string
  rtl: boolean
}

/** A journey on a custom domain, at `/<slug>` or as the domain's only journey at `/`. */
export function HostedJourney({
  hostname,
  journey,
  locale,
  rtl
}: HostedJourneyProps): ReactElement {
  const router = useRouter()
  const isIframe = typeof window !== 'undefined' && window.self !== window.top
  if (isIframe) {
    void router.push('/embed/[journeySlug]', `/embed/${journey.slug}`)
  }

  return (
    <>
      <Head>
        <link
          rel="alternate"
          type="application/json+oembed"
          href={`https://${
            process.env.NEXT_PUBLIC_VERCEL_URL ?? 'your.nextstep.is'
          }/api/oembed?url=https%3A%2F%2F${
            process.env.NEXT_PUBLIC_VERCEL_URL ?? 'your.nextstep.is'
          }%2F${journey.slug}&format=json`}
          title={journey.seoTitle ?? undefined}
        />
      </Head>
      <NextSeo
        nofollow
        noindex
        title={journey.seoTitle ?? undefined}
        description={journey.seoDescription ?? undefined}
        openGraph={{
          type: 'website',
          title: journey.seoTitle ?? undefined,
          url: `https://${hostname}/${journey.slug}`,
          description: journey.seoDescription ?? undefined,
          images:
            journey.primaryImageBlock?.src != null
              ? [
                  {
                    url: journey.primaryImageBlock.src,
                    width: journey.primaryImageBlock.width,
                    height: journey.primaryImageBlock.height,
                    alt: journey.primaryImageBlock.alt,
                    type: 'image/jpeg'
                  }
                ]
              : []
        }}
      />
      <JourneyPageWrapper journey={journey} rtl={rtl} locale={locale}>
        <JourneyRenderer />
      </JourneyPageWrapper>
    </>
  )
}

type HostSlugPageProps =
  | HostedJourneyProps
  | CampaignRouteProps
  | JourneyRedirectProps

// The route's dynamic segments. Typing them makes a misspelt key (such as
// `params.host`) fail type-check instead of reading `undefined`.
type HostSlugParams = { hostname: string; journeySlug: string; lang?: string }

// `/<segment>` on a custom domain is a region of its campaign first, then a
// journey slug (a region outranks a journey with the same spelling).
function HostSlugPage(props: HostSlugPageProps): ReactElement {
  if ('journeyRedirect' in props) return <JourneyCanonicalRedirect {...props} />
  if ('kind' in props) return <CampaignRoute {...props} />
  return <HostedJourney {...props} />
}

/** The journey at `/<slug>` on the domain, or not found. */
const hostSlugStaticProps: GetStaticProps<
  HostedJourneyProps,
  HostSlugParams
> = async (context) => {
  const hostname = context.params?.hostname ?? ''
  const apolloClient = createApolloClient()
  try {
    const { data } = await apolloClient.query<GetJourney, GetJourneyVariables>({
      query: GET_JOURNEY,
      variables: {
        id: context.params?.journeySlug ?? '',
        idType: IdType.slug,
        options: {
          hostname,
          status: JOURNEY_STATUS_EXCLUDE_DRAFT
        }
      }
    })
    // Apollo Client 4 types `data` as optional. The default `none` error
    // policy rejects rather than resolving without data, so this narrows
    // the type rather than guarding a reachable branch.
    if (data == null) throw new Error('GetJourney returned no data')
    requirePublicJourney(data.journey)

    const { rtl, locale } = getJourneyRTL(data.journey)
    return {
      props: {
        flags: await getFlags(),
        hostname,
        ...(await serverSideTranslations(
          locale ?? 'en',
          ['apps-journeys', 'libs-journeys-ui'],
          i18nConfig
        )),
        journey: data.journey,
        locale,
        rtl
      },
      revalidate: 60
    }
  } catch (e) {
    if (isJourneyNotFoundError(e)) {
      return {
        props: {
          ...(await serverSideTranslations(
            context.locale ?? 'en',
            ['apps-journeys', 'libs-journeys-ui'],
            i18nConfig
          ))
        },
        notFound: true,
        revalidate: 1
      }
    }
    throw e
  }
}

// Ordinary journey language aliases redirect to the canonical ISR entry.
export const getStaticProps: GetStaticProps<
  HostSlugPageProps,
  HostSlugParams
> = async (context) => {
  const result = await readCampaignPage(context)
  if (result.kind !== 'notACampaign')
    return await campaignStaticPropsFor(result, context.locale)
  if (context.params?.lang != null)
    return {
      props: {
        journeyRedirect: `/${encodeURIComponent(context.params?.journeySlug?.toString() ?? '')}`
      },
      revalidate: 60
    }
  return await hostSlugStaticProps(context)
}

export const getStaticPaths = getBlockingStaticPaths

export default HostSlugPage
