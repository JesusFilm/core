import { useMutation, useQuery } from '@apollo/client/react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useState } from 'react'

import { graphql } from '@core/shared/gql'
import { useFlags } from '@core/shared/ui/FlagsProvider'
import CloseIcon from '@core/shared/ui/icons/X2'

import { activeAgentGrant, useAgentRequest } from '../../libs/agentConnections'
import { useAuth } from '../../libs/auth'
import { getFirebaseAuth } from '../../libs/auth/firebase'
import { useMcpOnboarding } from '../McpOnboarding/McpOnboarding'

export const AI_SETUP_PROFILE = graphql(`
  query AiSetupProfile {
    getJourneyProfile {
      id
      userId
      aiSetupBannerDismissed
    }
  }
`)
export const DISMISS_AI_SETUP = graphql(`
  mutation DismissAiSetup {
    journeyProfileUpdate(input: { aiSetupBannerDismissed: true }) {
      id
      userId
      aiSetupBannerDismissed
    }
  }
`)

interface AiSetupBannerProps {
  onJourneyDetails?: () => void
}
interface AccountBannerProps extends AiSetupBannerProps {
  accountId: string
  issuer: string
}

export function AiSetupBanner({
  onJourneyDetails
}: AiSetupBannerProps): ReactElement | null {
  const { nextstepsMcp } = useFlags()
  const { user } = useAuth()
  const { issuer, publicUrl } = useMcpOnboarding()
  if (
    nextstepsMcp !== true ||
    !user ||
    user.isAnonymous ||
    !issuer ||
    !publicUrl
  )
    return null
  return (
    <AccountBanner
      key={user.id}
      accountId={user.id}
      issuer={issuer}
      onJourneyDetails={onJourneyDetails}
    />
  )
}

function AccountBanner({
  accountId,
  issuer,
  onJourneyDetails
}: AccountBannerProps): ReactElement | null {
  const { t } = useTranslation('apps-journeys-admin')
  const router = useRouter()
  const { data, error: profileError } = useQuery(AI_SETUP_PROFILE, {
    fetchPolicy: 'network-only',
    context: { expectedUserId: accountId }
  })
  const [dismiss, { loading: dismissing }] = useMutation(DISMISS_AI_SETUP)
  const send = useAgentRequest(issuer)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [tipOpen, setTipOpen] = useState(false)
  const profile = data?.getJourneyProfile
  if (
    !data ||
    profileError ||
    (profile && profile.userId !== accountId) ||
    profile?.aiSetupBannerDismissed === true
  )
    return null

  async function handleDismiss(): Promise<void> {
    setError(undefined)
    try {
      if (getFirebaseAuth().currentUser?.uid !== accountId)
        throw new Error('Session changed')
      await dismiss({ context: { expectedUserId: accountId } })
    } catch {
      setError(t('Could not dismiss the banner. Try again.'))
    }
  }
  async function handleSeeHow(): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const mode = await activeAgentGrant(send)
      if (mode === 'edit') {
        if (onJourneyDetails) onJourneyDetails()
        else setTipOpen(true)
      } else {
        await router.push(
          mode === 'view' ? '/agents?help=access#setup' : '/agents#setup'
        )
      }
    } catch {
      setError(
        t(
          'Connection details changed or are unavailable. Refresh and review again before approving.'
        )
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Stack
        direction="row"
        spacing={1}
        sx={{
          flexShrink: 0,
          alignItems: 'center',
          bgcolor: 'error.dark',
          color: 'common.white',
          px: 2,
          py: 0.5
        }}
      >
        <Typography variant="body2" sx={{ flex: 1 }}>
          {t('Use your AI agent to edit journeys.')}
        </Typography>
        <Button
          color="inherit"
          size="small"
          disabled={busy}
          onClick={handleSeeHow}
        >
          {busy ? t('Loading...') : t('See how')}
        </Button>
        <IconButton
          color="inherit"
          size="small"
          aria-label={t('Dismiss AI setup banner')}
          disabled={dismissing}
          onClick={handleDismiss}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      <Dialog open={tipOpen} onClose={() => setTipOpen(false)}>
        <DialogContent>
          {t(
            'Pick a journey, open Journey Details, and enable Allow AI editing.'
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTipOpen(false)}>{t('Close')}</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
