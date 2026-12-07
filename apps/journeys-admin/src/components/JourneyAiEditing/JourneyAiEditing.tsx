import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import FormControlLabel from '@mui/material/FormControlLabel'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'

import { graphql } from '@core/shared/gql'

export const JOURNEY_AI_EDITING = graphql(`
  query JourneyAiEditing($id: ID!) {
    journeyAiEditing(id: $id) {
      journeyId
      enabled
      generation
      revision
      status
      changeId
    }
  }
`)
export const JOURNEY_AI_EDITING_SET = graphql(`
  mutation JourneyAiEditingSet(
    $id: ID!
    $enabled: Boolean!
    $expectedRevision: String!
    $expectedGeneration: String!
    $requestId: String!
  ) {
    journeyAiEditingSet(
      id: $id
      enabled: $enabled
      expectedRevision: $expectedRevision
      expectedGeneration: $expectedGeneration
      requestId: $requestId
    ) {
      journeyId
      enabled
      generation
      revision
      status
      changeId
    }
  }
`)

export function JourneyAiEditing({
  journeyId
}: {
  journeyId: string
}): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const client = useApolloClient()
  const { data, error, loading, refetch } = useQuery(JOURNEY_AI_EDITING, {
    variables: { id: journeyId },
    fetchPolicy: 'network-only',
    pollInterval: 3000,
    notifyOnNetworkStatusChange: true
  })
  const [setAiEditing, { loading: saving }] = useMutation(
    JOURNEY_AI_EDITING_SET
  )
  const [message, setMessage] = useState<string>()
  const request = useRef<{
    id: string
    enabled: boolean
    expectedRevision: string
    expectedGeneration: string
    requestId: string
  } | null>(null)
  const state = data?.journeyAiEditing
  const pending = state?.status === 'PENDING'
  const savedEnabled = state?.enabled

  useEffect(() => {
    if (savedEnabled == null) return
    // Polling can observe a save after a Pending response or a lost response.
    client.cache.modify({
      id: client.cache.identify({ __typename: 'Journey', id: journeyId }),
      fields: { aiEditingEnabled: () => savedEnabled }
    })
  }, [client, journeyId, savedEnabled])

  async function handleChange(): Promise<void> {
    if (!state || saving || pending || error) return
    const input = {
      id: journeyId,
      enabled: !state.enabled,
      expectedRevision: state.revision,
      expectedGeneration: state.generation,
      requestId: uuidv4()
    }
    request.current = input
    await handleSave()
  }

  async function handleSave(): Promise<void> {
    if (!request.current) return
    setMessage(undefined)
    try {
      const result = await setAiEditing({ variables: request.current })
      request.current = null
      if (result.data?.journeyAiEditingSet.status === 'CONFLICT')
        setMessage(
          t('The journey changed. Review the current setting and try again.')
        )
      await refetch()
    } catch {
      setMessage(
        t('The setting could not be confirmed. Refresh or retry the request.')
      )
      await refetch().catch(() => undefined)
    } finally {
      // Evict inactive list data as well as refetching mounted badge queries.
      await client
        .refetchQueries({
          updateCache(cache) {
            cache.evict({
              id: cache.identify({ __typename: 'Journey', id: journeyId }),
              fieldName: 'aiEditingEnabled'
            })
          }
        })
        .catch(() => undefined)
    }
  }

  return (
    <Stack spacing={2}>
      <FormControlLabel
        label={t('Allow AI editing')}
        control={
          <Switch
            checked={state?.enabled ?? false}
            disabled={
              !state ||
              Boolean(error) ||
              loading ||
              saving ||
              pending ||
              request.current != null
            }
            onChange={handleChange}
          />
        }
      />
      <Typography role="status" aria-live="polite">
        {pending || saving
          ? t('Pending')
          : !state || error
            ? t('Setting unavailable')
            : state.enabled
              ? t('On')
              : t('Off')}
      </Typography>
      <Typography variant="body2">
        {t(
          'An authorized agent can edit enabled journeys when AI editing is available. Published changes are live. Turning this off does not unpublish your journey.'
        )}
      </Typography>
      {(message || error) && (
        <Alert severity="warning">
          {message ?? t('The setting is unavailable. Refresh to try again.')}
          <Button
            onClick={() =>
              request.current ? handleSave() : refetch().catch(() => undefined)
            }
            disabled={saving}
          >
            {request.current ? t('Retry request') : t('Refresh')}
          </Button>
        </Alert>
      )}
    </Stack>
  )
}
