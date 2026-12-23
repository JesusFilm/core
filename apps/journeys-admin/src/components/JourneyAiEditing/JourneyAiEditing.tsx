import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import FormControlLabel from '@mui/material/FormControlLabel'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import {
  type ReactElement,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import { v4 as uuidv4 } from 'uuid'

import { graphql } from '@core/shared/gql'
import { useFlags } from '@core/shared/ui/FlagsProvider'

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

interface JourneyAiEditingProps {
  journeyId: string
  journeyTitle?: string
  deferredSaveRef?: Ref<JourneyAiEditingSave>
  onDirtyChange?: (dirty: boolean) => void
  disabled?: boolean
}

export interface JourneyAiEditingSave {
  save: () => Promise<boolean>
}

export function JourneyAiEditing(
  props: JourneyAiEditingProps
): ReactElement | null {
  const { nextstepsMcp } = useFlags()
  if (nextstepsMcp !== true) return null
  return <JourneyAiEditingControl {...props} />
}

function JourneyAiEditingControl({
  journeyId,
  journeyTitle,
  deferredSaveRef,
  onDirtyChange,
  disabled = false
}: JourneyAiEditingProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const client = useApolloClient()
  const { data, error, loading, refetch } = useQuery(JOURNEY_AI_EDITING, {
    variables: { id: journeyId },
    fetchPolicy: 'network-only',
    pollInterval: 3000,
    notifyOnNetworkStatusChange: true
  })
  const [setAiEditing] = useMutation(JOURNEY_AI_EDITING_SET)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string>()
  const [draftEnabled, setDraftEnabled] = useState<boolean>()
  const request = useRef<{
    id: string
    enabled: boolean
    expectedRevision: string
    expectedGeneration: string
    requestId: string
  } | null>(null)
  const state = data?.journeyAiEditing
  const pending = state?.status === 'PENDING'
  const dirty = draftEnabled != null && draftEnabled !== state?.enabled

  useEffect(() => {
    if (
      request.current == null &&
      !saving &&
      !pending &&
      draftEnabled === state?.enabled
    )
      setDraftEnabled(undefined)
  }, [draftEnabled, pending, saving, state?.enabled])

  useEffect(() => {
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])

  useImperativeHandle(deferredSaveRef, () => ({ save: handleDeferredSave }))

  async function handleDeferredSave(): Promise<boolean> {
    if (request.current != null) return await handleSave()
    if (!dirty || draftEnabled == null) return true
    if (!state || error || saving || pending) return false
    setSaving(true)
    setMessage(undefined)
    try {
      const current = (await refetch()).data?.journeyAiEditing
      if (!current || current.status === 'PENDING') {
        setMessage(
          t('The setting could not be confirmed. Refresh or retry the request.')
        )
        return false
      }
      if (current.enabled === draftEnabled) {
        setDraftEnabled(undefined)
        return true
      }
      request.current = {
        id: journeyId,
        enabled: draftEnabled,
        expectedRevision: current.revision,
        expectedGeneration: current.generation,
        requestId: uuidv4()
      }
      return await handleSave()
    } catch {
      setMessage(
        t('The setting could not be confirmed. Refresh or retry the request.')
      )
      return false
    } finally {
      setSaving(false)
    }
  }

  async function handleChange(): Promise<void> {
    if (
      !state ||
      disabled ||
      saving ||
      pending ||
      error ||
      request.current != null
    )
      return
    if (deferredSaveRef != null) {
      const enabled = !(draftEnabled ?? state.enabled)
      setDraftEnabled(enabled === state.enabled ? undefined : enabled)
      setMessage(undefined)
      return
    }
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

  async function handleSave(): Promise<boolean> {
    if (!request.current) return false
    setSaving(true)
    setMessage(undefined)
    try {
      const result = await setAiEditing({ variables: request.current })
      if (!result.data) throw new Error('Missing AI editing response')
      request.current = null
      const conflict = result.data.journeyAiEditingSet.status === 'CONFLICT'
      if (conflict)
        setMessage(
          t('The journey changed. Review the current setting and try again.')
        )
      await refetch()
      if (!conflict) setDraftEnabled(undefined)
      return !conflict
    } catch {
      setMessage(
        t('The setting could not be confirmed. Refresh or retry the request.')
      )
      await refetch().catch(() => undefined)
      return false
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
      setSaving(false)
    }
  }

  return (
    <Stack spacing={2}>
      {state != null && (
        <FormControlLabel
          label={t('Allow AI editing')}
          control={
            <Switch
              checked={draftEnabled ?? state.enabled}
              disabled={
                !state ||
                disabled ||
                Boolean(error) ||
                saving ||
                pending ||
                request.current != null
              }
              onChange={handleChange}
            />
          }
        />
      )}
      <Typography role="status" aria-live="polite">
        {!state && loading && !error
          ? t('Loading')
          : pending || saving
            ? t('Pending')
            : !state || error
              ? t('Setting unavailable')
              : dirty
                ? t('Unsaved changes')
                : state.enabled
                  ? t('On')
                  : t('Off')}
      </Typography>
      <Typography variant="body2">
        {t(
          'An authorized agent can edit enabled journeys when AI editing is available. Published changes are live. Turning this off does not unpublish your journey.'
        )}
      </Typography>
      {state?.enabled && !pending && !error && (
        <Typography variant="body2">
          {t(
            'Use NextSteps MCP to open `{{journey}}`. Summarize its current flow and suggest one concrete change based on my goal. Wait for me to choose a change before saving it.',
            { journey: journeyTitle || journeyId }
          )}
        </Typography>
      )}
      {(message || error) && (
        <Alert severity="warning">
          {message ?? t('The setting is unavailable. Refresh to try again.')}
          {(deferredSaveRef == null || request.current == null) && (
            <Button
              onClick={() =>
                request.current
                  ? handleSave()
                  : refetch().catch(() => undefined)
              }
              disabled={saving}
            >
              {request.current ? t('Retry request') : t('Refresh')}
            </Button>
          )}
        </Alert>
      )}
    </Stack>
  )
}
