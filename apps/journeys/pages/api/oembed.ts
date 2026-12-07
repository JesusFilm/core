import { NextApiRequest, NextApiResponse } from 'next'

import { GET_JOURNEY } from '@core/journeys/ui/useJourneyQuery'

import { GetJourney } from '../../__generated__/GetJourney'
import { IdType } from '../../__generated__/globalTypes'
import { createApolloClient } from '../../src/libs/apolloClient'
import { isJourneyNotFoundError } from '../../src/libs/isJourneyNotFoundError'
import {
  JOURNEY_STATUS_EXCLUDE_DRAFT,
  requirePublicJourney
} from '../../src/libs/journeyQueryOptions'

const apolloClient = createApolloClient()

export default async function Handler(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<void> {
  try {
    const journeySlug = req.query.url?.toString().split('/').pop()
    const { data } = await apolloClient.query<GetJourney>({
      query: GET_JOURNEY,
      fetchPolicy: 'no-cache',
      variables: {
        id: journeySlug,
        idType: IdType.slug,
        options: {
          status: JOURNEY_STATUS_EXCLUDE_DRAFT
        }
      }
    })
    // Apollo Client 4 types `data` as optional. The default `none` error
    // policy rejects rather than resolving without data, so this narrows
    // the type rather than guarding a reachable branch.
    if (data == null) throw new Error('GetJourney returned no data')
    requirePublicJourney(data.journey)

    // this should match apps/journeys-admin/src/components/Editor/Properties/JourneyLink/EmbedJourneyDialog/EmbedJourneyDialog.tsx
    const providerUrl = `https://${
      process.env.NEXT_PUBLIC_VERCEL_URL ?? 'your.nextstep.is'
    }`
    const embedUrl = `${providerUrl}/embed/${data.journey.slug}`

    const oembed = {
      // oembed required fields
      type: 'rich',
      version: '1.0',
      // oembed rich type required fields
      // Self-closing iframe tag breaks embed on WordPress
      html: `<iframe src="${embedUrl}" style="border: 0; width: 360px; height: 640px;" allow="fullscreen; autoplay; web-share; clipboard-write" allowfullscreen></iframe>`,
      width: 360,
      height: 640,
      // oembed optional fields
      title: data.journey.seoTitle ?? undefined,
      provider_name: 'NextSteps',
      provider_url: providerUrl,
      thumbnail_url: data.journey.primaryImageBlock?.src,
      thumbnail_height: data.journey.primaryImageBlock?.height,
      thumbnail_width: data.journey.primaryImageBlock?.width
    }

    res.status(200).send(oembed)
  } catch (error) {
    if (isJourneyNotFoundError(error)) {
      res.status(404).send('journey not found')
    } else {
      res.status(500).send('server error')
    }
  }
}
