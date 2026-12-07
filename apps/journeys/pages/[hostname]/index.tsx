import { GetStaticProps } from 'next'
import dynamic from 'next/dynamic'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { ReactElement } from 'react'

import {
  GetJourneysSummary,
  GetJourneysSummaryVariables
} from '../../__generated__/GetJourneysSummary'
import i18nConfig from '../../next-i18next.config'
import {
  JourneyCanonicalRedirect,
  JourneyRedirectProps
} from '../../src/components/JourneyCanonicalRedirect'
import { createApolloClient } from '../../src/libs/apolloClient'
import { getFlags } from '../../src/libs/getFlags'
import {
  CampaignRouteProps,
  campaignStaticPropsFor,
  getBlockingStaticPaths,
  readCampaignPage
} from '../../src/libs/resolveCampaignPage'
import JourneysPage, { GET_JOURNEYS } from '../home'

// The campaign branch only renders for a Campaign Domain; collection and
// single-journey domains never download it.
const CampaignRoute = dynamic(
  async () =>
    (
      await import(
        /* webpackChunkName: "CampaignRoute" */ '../../src/components/CampaignRoute'
      )
    ).CampaignRoute
)

interface HostCollectionProps {
  journeys?: GetJourneysSummary['journeys']
}

type HostRootPageProps =
  | HostCollectionProps
  | CampaignRouteProps
  | JourneyRedirectProps

// The route's dynamic segment. Typing it makes a misspelt key (such as
// `params.host`) fail type-check instead of reading `undefined`.
type HostRootParams = { hostname: string; lang?: string }

// A custom domain renders its Campaign or journey collection at `/`.
// A single journey redirects to its canonical page and shares its ISR cache.
function HostRootPage(props: HostRootPageProps): ReactElement {
  if ('journeyRedirect' in props) return <JourneyCanonicalRedirect {...props} />
  if ('kind' in props) return <CampaignRoute {...props} />
  return <JourneysPage journeys={props.journeys ?? []} />
}

/** The domain's collection, a redirect to its only journey, or not found. */
const hostRootStaticProps: GetStaticProps<
  HostCollectionProps | JourneyRedirectProps,
  HostRootParams
> = async (context) => {
  const hostname = context.params?.hostname ?? ''
  const apolloClient = createApolloClient()
  const { data } = await apolloClient.query<
    GetJourneysSummary,
    GetJourneysSummaryVariables
  >({
    query: GET_JOURNEYS,
    variables: {
      options: {
        hostname,
        journeyCollection: true
      }
    }
  })
  // Apollo Client 4 types `data` as optional. The default `none` error
  // policy rejects rather than resolving without data, so this narrows
  // the type rather than guarding a reachable branch.
  if (data == null) throw new Error('GetJourneysSummary returned no data')

  if (data.journeys === null) {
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
  if (data.journeys.length === 1) {
    return {
      props: {
        journeyRedirect: `/${encodeURIComponent(data.journeys[0].slug)}`
      },
      revalidate: 60
    }
  }
  return {
    props: {
      flags: await getFlags(),
      ...(await serverSideTranslations(
        context.locale ?? 'en',
        ['apps-journeys', 'libs-journeys-ui'],
        i18nConfig
      )),
      journeys: data.journeys
    },
    revalidate: 60
  }
}

// Campaign Domain first: its published campaign owns `/`. Also the route of
// `_lang/[lang]`: collections ignore the tag, single journeys redirect.
export const getStaticProps: GetStaticProps<
  HostRootPageProps,
  HostRootParams
> = async (context) => {
  const result = await readCampaignPage(context)
  if (result.kind === 'notACampaign') return await hostRootStaticProps(context)
  return await campaignStaticPropsFor(result, context.locale)
}

export const getStaticPaths = getBlockingStaticPaths

export default HostRootPage
