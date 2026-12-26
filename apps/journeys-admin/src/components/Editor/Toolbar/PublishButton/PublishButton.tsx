import { gql } from '@apollo/client'
import { useMutation, useQuery } from '@apollo/client/react'
import Button from '@mui/material/Button'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, useEffect, useState } from 'react'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { JOURNEY_FIELDS } from '@core/journeys/ui/JourneyProvider/journeyFields'

import {
  GetJourneyPublishPermission,
  GetJourneyPublishPermissionVariables
} from '../../../../../__generated__/GetJourneyPublishPermission'
import {
  PublishDraftJourney,
  PublishDraftJourneyVariables
} from '../../../../../__generated__/PublishDraftJourney'

export const GET_JOURNEY_PUBLISH_PERMISSION = gql`
  query GetJourneyPublishPermission($id: ID!) {
    journeyPublishPermission(id: $id)
  }
`
export const PUBLISH_DRAFT_JOURNEY = gql`
  ${JOURNEY_FIELDS}
  mutation PublishDraftJourney($id: ID!) {
    journeyPublish(id: $id) {
      ...JourneyFields
    }
  }
`

export function PublishButton(): ReactElement | null {
  const { journey } = useJourney()
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const [publishedJourneyId, setPublishedJourneyId] = useState<string>()
  useEffect(() => {
    if (journey?.id === publishedJourneyId && journey?.status !== 'draft')
      setPublishedJourneyId(undefined)
  }, [journey?.id, journey?.status, publishedJourneyId])
  const eligible = journey?.status === 'draft' && journey.template !== true
  const { data } = useQuery<
    GetJourneyPublishPermission,
    GetJourneyPublishPermissionVariables
  >(GET_JOURNEY_PUBLISH_PERMISSION, {
    variables: { id: journey?.id ?? '' },
    skip: !eligible,
    fetchPolicy: 'no-cache'
  })
  const [publish, { loading }] = useMutation<
    PublishDraftJourney,
    PublishDraftJourneyVariables
  >(PUBLISH_DRAFT_JOURNEY, { fetchPolicy: 'no-cache' })
  if (!eligible || data?.journeyPublishPermission !== true || !journey)
    return null
  const handlePublish = async (): Promise<void> => {
    try {
      const result = await publish({
        variables: { id: journey.id },
        context: { editorSnapshotJourneyId: journey.id }
      })
      if (result.data?.journeyPublish == null)
        throw new Error('Publish refused')
      setPublishedJourneyId(journey.id)
      enqueueSnackbar(t('Journey published'), { variant: 'success' })
    } catch {
      enqueueSnackbar(
        t('Unable to publish. Check your current access and try again.'),
        { variant: 'error' }
      )
    }
  }
  return (
    <Button
      variant="contained"
      loading={loading}
      disabled={publishedJourneyId === journey.id}
      onClick={() => {
        void handlePublish()
      }}
    >
      {t('Publish')}
    </Button>
  )
}
