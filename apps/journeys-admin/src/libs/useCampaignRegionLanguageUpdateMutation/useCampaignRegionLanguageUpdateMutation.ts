import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'

import {
  CampaignRegionLanguageUpdate,
  CampaignRegionLanguageUpdateVariables
} from '../../../__generated__/CampaignRegionLanguageUpdate'
import { CAMPAIGN_REGION_LANGUAGE_FIELDS } from '../useCampaignQuery'

export const CAMPAIGN_REGION_LANGUAGE_UPDATE = gql`
  ${CAMPAIGN_REGION_LANGUAGE_FIELDS}
  mutation CampaignRegionLanguageUpdate(
    $id: ID!
    $input: CampaignRegionLanguageUpdateInput!
    $expectedJourneyId: ID
    $expectedUrlJourneyId: ID
  ) {
    campaignRegionLanguageUpdate(
      id: $id
      input: $input
      expectedJourneyId: $expectedJourneyId
      expectedUrlJourneyId: $expectedUrlJourneyId
    ) {
      ...CampaignRegionLanguageFields
    }
  }
`

/** Link, swap, unlink or re-describe a Share Language's journey; the row is normalised from the result. */
export function useCampaignRegionLanguageUpdateMutation(
  options?: useMutation.Options<
    CampaignRegionLanguageUpdate,
    CampaignRegionLanguageUpdateVariables
  >
): useMutation.ResultTuple<
  CampaignRegionLanguageUpdate,
  CampaignRegionLanguageUpdateVariables
> {
  return useMutation<
    CampaignRegionLanguageUpdate,
    CampaignRegionLanguageUpdateVariables
  >(CAMPAIGN_REGION_LANGUAGE_UPDATE, options)
}
