import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'

import { useTeam } from '@core/journeys/ui/TeamProvider'
import { graphql } from '@core/shared/gql'
import { useFlags } from '@core/shared/ui/FlagsProvider'
import CloseIcon from '@core/shared/ui/icons/X2'

import type {
  GetCustomDomains,
  GetCustomDomainsVariables
} from '../../../__generated__/GetCustomDomains'
import {
  type AgentConnectionPage,
  activeAgentGrant,
  useAgentRequest
} from '../../libs/agentConnections'
import { useAuth } from '../../libs/auth'
import { getFirebaseAuth } from '../../libs/auth/firebase'
import {
  readBannerSetupIntent,
  saveBannerSetupIntent
} from '../../libs/bannerSetupIntent'
import { ADMIN_JOURNEY_AI_EDITING } from '../../libs/useAdminJourneyAiEditingQuery'
import { GET_CUSTOM_DOMAINS } from '../../libs/useCustomDomainsQuery/useCustomDomainsQuery'
import { useAgentPrompt } from '../AgentPrompt/AgentPrompt'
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

export const CREATE_AI_STARTER = graphql(`
  mutation CreateAiStarter($id: ID!, $teamId: ID!) {
    journeyCreate(
      input: {
        id: $id
        title: "Untitled Journey"
        languageId: "529"
        aiStarter: true
      }
      teamId: $teamId
    ) {
      id
      slug
      status
      team {
        id
      }
    }
  }
`)

interface AiSetupBannerProps {
  onJourneyDetails?: () => void
  journey?: { id: string; slug: string; team?: { id: string } | null }
}
interface AccountBannerProps extends AiSetupBannerProps {
  accountId: string
  issuer: string | null
}

export function AiSetupBanner(props: AiSetupBannerProps): ReactElement | null {
  const { nextstepsMcp } = useFlags()
  const { user } = useAuth()
  const { issuer } = useMcpOnboarding()
  if (nextstepsMcp !== true || !user || user.isAnonymous) return null
  return (
    <AccountBanner
      key={user.id}
      accountId={user.id}
      issuer={issuer}
      {...props}
    />
  )
}

function AccountBanner({
  accountId,
  issuer,
  onJourneyDetails,
  journey
}: AccountBannerProps): ReactElement | null {
  const { t } = useTranslation('apps-journeys-admin')
  const [bannerElement, setBannerElement] = useState<HTMLDivElement | null>(
    null
  )
  useEffect(() => {
    const region = bannerElement?.closest<HTMLElement>(
      '[data-ai-setup-banner-region]'
    )
    if (!bannerElement || !region) return

    // Share the wrapped height, including the safe area and errors, without
    // reserving space in the viewport. Scroll tails and floating controls use it.
    function handleResize(): void {
      region?.style.setProperty(
        '--ai-setup-banner-height',
        `${bannerElement?.getBoundingClientRect().height ?? 0}px`
      )
    }
    handleResize()
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : undefined
    observer?.observe(bannerElement)
    window.addEventListener('resize', handleResize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', handleResize)
      region.style.removeProperty('--ai-setup-banner-height')
    }
  }, [bannerElement])
  const router = useRouter()
  const { activeTeam } = useTeam()
  const copyPrompt = useAgentPrompt()
  const { data, error: profileError } = useQuery(AI_SETUP_PROFILE, {
    fetchPolicy: 'network-only',
    context: { expectedUserId: accountId }
  })
  const { data: aiState } = useQuery(ADMIN_JOURNEY_AI_EDITING, {
    variables: { id: journey?.id ?? '' },
    skip: !journey
  })
  const [checkStarterAiEditing] = useLazyQuery(ADMIN_JOURNEY_AI_EDITING, {
    fetchPolicy: 'network-only'
  })
  const [dismiss, { loading: dismissing }] = useMutation(DISMISS_AI_SETUP)
  const [createStarter] = useMutation(CREATE_AI_STARTER)
  const [getCustomDomains] = useLazyQuery<
    GetCustomDomains,
    GetCustomDomainsVariables
  >(GET_CUSTOM_DOMAINS, { fetchPolicy: 'network-only' })
  const send = useAgentRequest(issuer)
  const [mode, setMode] = useState<'edit' | 'view' | 'none'>('none')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const running = useRef(false)
  const mounted = useRef(true)
  const activeTeamId = useRef(activeTeam?.id)
  activeTeamId.current = activeTeam?.id
  const currentJourneyId = useRef(journey?.id)
  currentJourneyId.current = journey?.id
  const starterAttempt = useRef<{ teamId: string; id: string } | null>(null)
  const setupAttempt = useRef<string | null>(null)
  useEffect(() => {
    mounted.current = true
    let cancelled = false
    readBannerSetupIntent(accountId)
    setLoading(true)
    void activeAgentGrant(send)
      .catch(() => 'none' as const)
      .then((value) => {
        if (cancelled) return
        setMode(value)
        setLoading(false)
      })
    return () => {
      cancelled = true
      mounted.current = false
    }
  }, [send, accountId])
  const profile = data?.getJourneyProfile
  if (
    !data ||
    profileError ||
    (profile && profile.userId !== accountId) ||
    profile?.aiSetupBannerDismissed === true
  )
    return null

  const aiEnabled = aiState?.adminJourney.aiEditingEnabled === true
  const editor = Boolean(onJourneyDetails)
  const isCurrent = (): boolean =>
    mounted.current && getFirebaseAuth().currentUser?.uid === accountId
  async function journeyUrl(teamId: string, slug: string): Promise<string> {
    const result = await getCustomDomains({
      variables: { teamId },
      context: { expectedUserId: accountId }
    })
    if (!result.data) throw new Error('Journey hostname unconfirmed')
    const hostname =
      result.data.customDomains.find((domain) => domain.routeAllTeamJourneys)
        ?.name ??
      result.data.customDomains.find(
        (domain) => domain.journeyCollection != null
      )?.name
    return new URL(
      '/' + slug,
      hostname
        ? 'https://' + hostname
        : (process.env.NEXT_PUBLIC_JOURNEYS_URL ?? 'https://your.nextstep.is')
    ).href
  }

  function journeyPrompt(url: string): string {
    return t(
      'Use NextSteps MCP to update the journey at {{journeyUrl}}. Make it a short, welcoming introduction to the Christian gospel for someone exploring faith.\n\nHelp the reader understand that God loves them and wants them to know him. Explain how sin separates us from God and how Jesus’ death and resurrection make it possible to be reconciled to God. Show what it means to respond by trusting Jesus as Savior and Lord. End with a gentle invitation to respond in faith or keep exploring.\n\nDecide how to split the story across cards so it flows naturally. Give readers meaningful choices they can tap, such as exploring a question, taking a moment to reflect, or continuing to the next part. Use relevant images where they help communicate the point of the card, and keep the text and buttons easy to read.\n\nWhichever path a reader takes, add further-reading links to the final card they land on. Choose resources that fit that ending and use link labels that tell readers what they’ll find.',
      { journeyUrl: url }
    )
  }

  async function handleDismiss(): Promise<void> {
    setError(undefined)
    try {
      if (!isCurrent()) throw new Error('Session changed')
      await dismiss({ context: { expectedUserId: accountId } })
    } catch {
      setError(t('Could not dismiss the banner. Try again.'))
    }
  }

  async function handleAction(): Promise<void> {
    if (running.current || loading || !isCurrent()) return
    running.current = true
    setBusy(true)
    setError(undefined)
    try {
      if (mode !== 'edit') {
        // Keep the guide reachable even when connection management is unavailable.
        try {
          const page = await send<AgentConnectionPage>('', {})
          if (!isCurrent()) return
          setupAttempt.current ??= uuidv4()
          await send('/banner-start', {
            csrf: page.csrf,
            attemptId: setupAttempt.current
          })
          if (!isCurrent()) return
          saveBannerSetupIntent(accountId, setupAttempt.current)
        } catch {
          if (!isCurrent()) return
        }
        await router.push(
          mode === 'view' ? '/agents?help=access#setup' : '/agents#setup'
        )
        return
      }
      if (editor) {
        if (!aiEnabled) {
          onJourneyDetails?.()
          return
        }
        if (!journey?.team) throw new Error('Journey team unavailable')
        const teamId = activeTeamId.current
        const url = await journeyUrl(journey.team.id, journey.slug)
        if (
          !isCurrent() ||
          activeTeamId.current !== teamId ||
          currentJourneyId.current !== journey.id
        )
          return
        await copyPrompt(accountId, journeyPrompt(url))
        return
      }
      const teamId = activeTeam?.id
      if (!teamId) throw new Error('Select a team')
      const storageKey = 'nextsteps.aiStarter:' + accountId + ':' + teamId
      if (starterAttempt.current?.teamId !== teamId) {
        let saved: string | null = null
        try {
          saved = sessionStorage.getItem(storageKey)
        } catch {
          /* A ref still preserves retries in this tab. */
        }
        starterAttempt.current = { teamId, id: saved ?? uuidv4() }
        try {
          sessionStorage.setItem(storageKey, starterAttempt.current.id)
        } catch {
          /* Creation remains usable. */
        }
      }
      const result = await createStarter({
        variables: { id: starterAttempt.current.id, teamId },
        context: { expectedUserId: accountId }
      })
      if (!isCurrent() || activeTeamId.current !== teamId) return
      const created = result.data?.journeyCreate
      if (
        !created ||
        created.status !== 'published' ||
        created.team?.id !== teamId
      )
        throw new Error('Starter unconfirmed')
      const confirmation = await checkStarterAiEditing({
        variables: { id: created.id },
        context: { expectedUserId: accountId }
      })
      if (!isCurrent() || activeTeamId.current !== teamId) return
      if (confirmation.data?.adminJourney.aiEditingEnabled !== true)
        throw new Error('Starter unconfirmed')
      const url = await journeyUrl(created.team.id, created.slug)
      if (!isCurrent() || activeTeamId.current !== teamId) return
      const opened = await router.push('/journeys/' + created.id)
      if (!opened) throw new Error('Navigation interrupted')
      starterAttempt.current = null
      try {
        sessionStorage.removeItem(storageKey)
      } catch {
        /* The confirmed result is already retained. */
      }
      if (
        getFirebaseAuth().currentUser?.uid !== accountId ||
        activeTeamId.current !== teamId
      )
        return
      await copyPrompt(accountId, journeyPrompt(url))
    } catch {
      if (isCurrent())
        setError(
          editor
            ? t('Could not prepare the prompt. Try again.')
            : t(
                'Could not confirm the starter. Try again to recover the same journey.'
              )
        )
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const text =
    mode === 'view'
      ? t('Your agent can view journeys. Give it edit access to make changes.')
      : mode !== 'edit'
        ? t('Connect an AI agent to help edit your journeys.')
        : !editor
          ? t(
              'Try the new AI editor. Create a published journey with AI editing on.'
            )
          : aiEnabled
            ? t('Try your AI agent on this journey.')
            : t('Turn on AI editing to let your agent work on this journey.')
  const action =
    mode === 'view'
      ? t('Get edit access')
      : mode !== 'edit'
        ? t('Connect an agent')
        : editor && !aiEnabled
          ? t('Open Journey Details')
          : t('Try now')
  return (
    <Box
      ref={setBannerElement}
      data-testid="AiSetupBanner"
      sx={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        maxHeight: '100%',
        overflowY: 'auto',
        bgcolor: 'primary.main',
        pb: 'env(safe-area-inset-bottom, 0px)',
        zIndex: (theme) => theme.zIndex.modal - 1
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: 'flex-start',
          bgcolor: 'primary.main',
          color: 'primary.contrastText',
          pl: (theme) =>
            `max(${theme.spacing(2)}, env(safe-area-inset-left, 0px))`,
          pr: (theme) =>
            `max(${theme.spacing(2)}, env(safe-area-inset-right, 0px))`,
          py: 1
        }}
      >
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{
            alignItems: { xs: 'flex-start', sm: 'center' },
            flex: 1,
            minWidth: 0
          }}
        >
          <Typography
            variant="body2"
            sx={{ flex: 1, overflowWrap: 'anywhere' }}
          >
            {text}
          </Typography>
          <Button
            variant="contained"
            size="small"
            disabled={
              busy || loading || (mode === 'edit' && !editor && !activeTeam)
            }
            aria-busy={busy || loading}
            onClick={handleAction}
            sx={{
              flexShrink: 0,
              bgcolor: 'common.white',
              color: 'primary.main',
              '&:hover': { bgcolor: 'grey.100' },
              '&.Mui-focusVisible': {
                outline: '2px solid',
                outlineColor: 'primary.contrastText',
                outlineOffset: 3
              },
              '&.Mui-disabled': { bgcolor: 'grey.200', color: 'grey.600' }
            }}
          >
            {busy || loading ? t('Loading...') : action}
          </Button>
        </Stack>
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
    </Box>
  )
}
