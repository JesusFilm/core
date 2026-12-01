import { ApolloCache, gql } from '@apollo/client'
import { useLazyQuery, useMutation } from '@apollo/client/react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useState } from 'react'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import AlertCircleIcon from '@core/shared/ui/icons/AlertCircle'

import { DeleteHost } from '../../../../../../../../../__generated__/DeleteHost'
import {
  GetAllTeamHosts,
  GetAllTeamHostsVariables
} from '../../../../../../../../../__generated__/GetAllTeamHosts'
import { useHostCreate } from '../../../../../../../../libs/useHostCreate'
import { useHostUpdateMutation } from '../../../../../../../../libs/useHostUpdateMutation'
import { useUpdateJourneyHostMutation } from '../../../../../../../../libs/useUpdateJourneyHostMutation'

import { HostAvatarsButton } from './HostAvatarsButton'
import { HostTitleFieldForm } from './HostTitleFieldForm'

export const DELETE_HOST = gql`
  mutation DeleteHost($id: ID!, $teamId: ID!) {
    hostDelete(id: $id, teamId: $teamId) {
      id
    }
  }
`

// Matches how StepFooter joins a host's title and location, so the prefilled
// name reads the same as what viewers already see.
function getHostDisplayName(title: string, location: string): string {
  return [title.trim(), location].filter((part) => part !== '').join(' · ')
}

interface HostFormTabProps {
  handleSelection: (value: 'selection' | 'list') => void
  getAllTeamHostsQuery: useLazyQuery.ExecFunction<
    GetAllTeamHosts,
    GetAllTeamHostsVariables
  >
}

export function HostForm({
  handleSelection,
  getAllTeamHostsQuery
}: HostFormTabProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { journey } = useJourney()
  const { updateHost } = useHostUpdateMutation()
  const [hostDelete] = useMutation<DeleteHost>(DELETE_HOST)
  const [journeyHostUpdate] = useUpdateJourneyHostMutation()
  const createHost = useHostCreate()
  const host = journey?.host

  const hostLocation = host?.location?.trim() ?? ''
  const [name, setName] = useState(
    host == null ? '' : getHostDisplayName(host.title, hostLocation)
  )

  const handleClear = async (): Promise<void> => {
    if (journey?.id == null) return
    if (host != null && journey?.team != null) {
      try {
        await hostDelete({
          variables: { id: host.id, teamId: journey.team.id },
          update(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            cache: ApolloCache
          ) {
            cache.evict({
              id: cache.identify({ __typename: 'Host', id: host.id })
            })
          }
        })
      } catch (e) {}
    }
    await journeyHostUpdate({
      variables: { id: journey?.id, input: { hostId: null } }
    })
    if (journey?.team != null) {
      await getAllTeamHostsQuery({ variables: { teamId: journey.team.id } })
    }
    handleSelection('selection')
  }

  async function handleTitleChange(value: string): Promise<void> {
    setName(value)
    if (host == null) {
      await createHost({ title: value })
      return
    }
    // Location is no longer edited separately: it was folded into the name
    // field above, so clear it on save or the footer would show it twice.
    // Check the stored value, not the trimmed one: the footer renders a
    // separator for any non-empty location, including whitespace only.
    const hasStoredLocation = host.location != null && host.location !== ''
    await updateHost({
      id: host.id,
      teamId: host.teamId,
      input: hasStoredLocation
        ? { title: value, location: '' }
        : { title: value }
    })
  }

  return (
    <Box data-testid="HostForm">
      <Stack
        direction="row"
        sx={{
          justifyContent: 'space-between',
          alignItems: 'center',
          px: 4,
          py: 2
        }}
      >
        {journey?.host != null ? (
          <Button variant="outlined" size="small" onClick={handleClear}>
            {t('Clear')}
          </Button>
        ) : (
          <Button
            variant="outlined"
            size="small"
            onClick={() => handleSelection('list')}
          >
            {t('Back')}
          </Button>
        )}
      </Stack>
      <Stack
        sx={{
          gap: 6,
          p: 4
        }}
      >
        <HostTitleFieldForm value={name} onChange={handleTitleChange} />
        <HostAvatarsButton />
      </Stack>
      <Divider />
      <Stack
        direction="row"
        sx={{
          alignItems: 'center',
          gap: 3,
          p: 4
        }}
      >
        <AlertCircleIcon />
        <Typography variant="subtitle2">
          {t(
            'Edits: Making changes here will apply to all journeys that share this Host.'
          )}
        </Typography>
      </Stack>
      <Divider />
    </Box>
  )
}
