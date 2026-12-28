import { gql } from '@apollo/client'
import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Fab from '@mui/material/Fab'
import Stack from '@mui/material/Stack'
import { darken, styled } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import { onAuthStateChanged } from 'firebase/auth'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'

import { JOURNEY_FIELDS } from '@core/journeys/ui/JourneyProvider/journeyFields'
import { useTeam } from '@core/journeys/ui/TeamProvider'
import { graphql } from '@core/shared/gql'
import { useFlags } from '@core/shared/ui/FlagsProvider'
import CloseIcon from '@core/shared/ui/icons/X2'

import type {
  CreateAiStarter,
  CreateAiStarterVariables
} from '../../../__generated__/CreateAiStarter'
import type {
  GetCustomDomains,
  GetCustomDomainsVariables
} from '../../../__generated__/GetCustomDomains'
import {
  type AgentConnectionPage,
  hasActiveEditConnection,
  useAgentRequest
} from '../../libs/agentConnections'
import { AI_ACCENT_COLOR } from '../../libs/aiColor'
import { type User, useAuth } from '../../libs/auth'
import { getFirebaseAuth } from '../../libs/auth/firebase'
import {
  readBannerSetupIntent,
  saveBannerSetupIntent
} from '../../libs/bannerSetupIntent'
import { ADMIN_JOURNEY_AI_EDITING } from '../../libs/useAdminJourneyAiEditingQuery'
import { GET_CUSTOM_DOMAINS } from '../../libs/useCustomDomainsQuery/useCustomDomainsQuery'
import { useAgentPrompt } from '../AgentPrompt/AgentPrompt'
import { useMcpOnboarding } from '../McpOnboarding'

const Banner = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'collapsed'
})<{ collapsed: boolean }>(({ theme, collapsed }) => ({
  backgroundColor: collapsed ? 'transparent' : AI_ACCENT_COLOR,
  color: theme.palette.common.white
}))

const BannerAction = styled(Button)(({ theme }) => ({
  flexShrink: 0,
  backgroundColor: theme.palette.common.white,
  color: AI_ACCENT_COLOR,
  '&:hover': { backgroundColor: theme.palette.grey[100] },
  '&.Mui-focusVisible': {
    outline: '2px solid',
    outlineColor: theme.palette.common.white,
    outlineOffset: 3
  },
  '&.Mui-disabled': {
    backgroundColor: theme.palette.grey[200],
    color: theme.palette.grey[600]
  }
}))

const BannerToggle = styled(Fab, {
  shouldForwardProp: (prop) => prop !== 'collapsed'
})<{ collapsed: boolean }>(({ theme, collapsed }) => ({
  backgroundColor: AI_ACCENT_COLOR,
  color: theme.palette.common.white,
  '&:hover': { backgroundColor: darken(AI_ACCENT_COLOR, 0.2) },
  '&.Mui-focusVisible': {
    outline: '2px solid',
    outlineColor: collapsed ? AI_ACCENT_COLOR : theme.palette.common.white,
    outlineOffset: 2
  }
}))

export const AI_SETUP_PROFILE = graphql(`
  query AiSetupProfile {
    getJourneyProfile {
      id
      userId
      aiSetupBannerDismissed
    }
  }
`)

export const SET_AI_SETUP_BANNER_STATE = graphql(`
  mutation SetAiSetupBannerState($collapsed: Boolean!) {
    journeyProfileUpdate(input: { aiSetupBannerDismissed: $collapsed }) {
      id
      userId
      aiSetupBannerDismissed
    }
  }
`)

export const CREATE_AI_STARTER = gql`
  ${JOURNEY_FIELDS}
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
      ...JourneyFields
    }
  }
`

interface AiSetupBannerProps {
  user?: User | null
  onJourneyDetails?: () => void
  journey?: { id: string; slug: string; team?: { id: string } | null }
}
interface AccountBannerProps extends AiSetupBannerProps {
  accountId: string
  issuer: string | null
  token: string
}

export function AiSetupBanner(props: AiSetupBannerProps): ReactElement | null {
  const { nextstepsMcp } = useFlags()
  const { user: contextUser } = useAuth()
  const user = props.user ?? contextUser
  const { issuer } = useMcpOnboarding()
  if (nextstepsMcp !== true || !user || user.isAnonymous) return null
  return (
    <AccountBanner
      key={user.id}
      accountId={user.id}
      token={user.token}
      issuer={issuer}
      {...props}
    />
  )
}

function AccountBanner({
  accountId,
  token,
  issuer,
  onJourneyDetails,
  journey
}: AccountBannerProps): ReactElement | null {
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const bannerId = useId()
  const [pendingCollapse, setPendingCollapse] = useState<boolean>()
  const togglePending = useRef(false)
  const { data: profileData, loading: loadingPreference } = useQuery(
    AI_SETUP_PROFILE,
    {
      fetchPolicy: 'cache-and-network',
      context: { expectedUserId: accountId }
    }
  )
  const [saveBannerState] = useMutation(SET_AI_SETUP_BANNER_STATE)
  const profile = profileData?.getJourneyProfile
  const collapsed =
    pendingCollapse ??
    (profile?.userId === accountId && profile.aiSetupBannerDismissed === true)
  const [bannerElement, setBannerElement] = useState<HTMLDivElement | null>(
    null
  )
  useEffect(() => {
    if (!bannerElement) return
    const overlay = bannerElement
    const region = overlay.closest<HTMLElement>('[data-ai-setup-banner-region]')
    if (!region) return
    const regionStyle = region.style

    // Keep other floating buttons clear of the AI toggle. Only the expanded
    // banner needs room at the end of scrolling content.
    function handleResize(): void {
      const height = `${overlay.getBoundingClientRect().height}px`
      regionStyle.setProperty('--ai-setup-overlay-height', height)
      if (!collapsed)
        regionStyle.setProperty('--ai-setup-banner-height', height)
    }
    handleResize()
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : undefined
    observer?.observe(overlay)
    window.addEventListener('resize', handleResize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', handleResize)
      regionStyle.removeProperty('--ai-setup-banner-height')
      regionStyle.removeProperty('--ai-setup-overlay-height')
    }
  }, [bannerElement, collapsed])
  const router = useRouter()
  const { activeTeam } = useTeam()
  const copyPrompt = useAgentPrompt()
  const { data: aiState } = useQuery(ADMIN_JOURNEY_AI_EDITING, {
    variables: { id: journey?.id ?? '' },
    skip: !journey
  })
  const [checkStarterAiEditing] = useLazyQuery(ADMIN_JOURNEY_AI_EDITING, {
    fetchPolicy: 'network-only'
  })
  const [createStarter] = useMutation<
    CreateAiStarter,
    CreateAiStarterVariables
  >(CREATE_AI_STARTER)
  const [getCustomDomains] = useLazyQuery<
    GetCustomDomains,
    GetCustomDomainsVariables
  >(GET_CUSTOM_DOMAINS, { fetchPolicy: 'network-only' })
  const send = useAgentRequest(issuer)
  const [mode, setMode] = useState<'edit' | 'none'>('none')
  const [lookupError, setLookupError] = useState(false)
  const [lookupAttempt, setLookupAttempt] = useState(0)
  const [sessionChanged, setSessionChanged] = useState(false)
  const invalidSession = useRef(false)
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
    const controller = new AbortController()
    const unsubscribe = onAuthStateChanged(getFirebaseAuth(), (user) => {
      if (user?.uid === accountId) {
        if (invalidSession.current) {
          invalidSession.current = false
          setLoading(true)
          setMode('none')
          setSessionChanged(false)
          setLookupAttempt((attempt) => attempt + 1)
        }
        return
      }
      invalidSession.current = true
      controller.abort()
      setSessionChanged(true)
    })
    readBannerSetupIntent(accountId)
    setLoading(true)
    setLookupError(false)
    setMode('none')
    async function loadActiveEditConnection(): Promise<boolean> {
      if (lookupAttempt === 0)
        return hasActiveEditConnection(token, controller.signal)
      const auth = getFirebaseAuth()
      await auth.authStateReady()
      if (
        controller.signal.aborted ||
        invalidSession.current ||
        auth.currentUser?.uid !== accountId
      )
        throw new Error('Session changed')
      const currentToken = await auth.currentUser.getIdToken()
      if (
        controller.signal.aborted ||
        invalidSession.current ||
        auth.currentUser?.uid !== accountId
      )
        throw new Error('Session changed')
      return hasActiveEditConnection(currentToken, controller.signal)
    }
    void loadActiveEditConnection()
      .then((value) => {
        if (controller.signal.aborted || invalidSession.current) return
        setMode(value ? 'edit' : 'none')
        setLoading(false)
      })
      .catch(() => {
        if (controller.signal.aborted || invalidSession.current) return
        setLookupError(true)
        setLoading(false)
      })
    return () => {
      controller.abort()
      unsubscribe()
      mounted.current = false
    }
  }, [token, accountId, lookupAttempt])
  const aiEnabled = aiState?.adminJourney.aiEditingEnabled === true
  const editor = Boolean(onJourneyDetails)
  const isCurrent = (): boolean =>
    mounted.current &&
    !invalidSession.current &&
    getFirebaseAuth().currentUser?.uid === accountId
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

  async function handleToggleBanner(): Promise<void> {
    if (togglePending.current || loadingPreference) return
    const next = !collapsed
    togglePending.current = true
    setPendingCollapse(next)
    try {
      const { data } = await saveBannerState({
        variables: { collapsed: next },
        context: { expectedUserId: accountId },
        update(cache, result) {
          const updated = result.data?.journeyProfileUpdate
          if (
            updated?.userId === accountId &&
            updated.aiSetupBannerDismissed === next &&
            getFirebaseAuth().currentUser?.uid === accountId
          ) {
            cache.writeQuery({
              query: AI_SETUP_PROFILE,
              data: { getJourneyProfile: updated }
            })
          }
        }
      })
      if (
        data?.journeyProfileUpdate?.userId !== accountId ||
        data.journeyProfileUpdate.aiSetupBannerDismissed !== next
      )
        throw new Error('Banner preference not saved')
    } catch {
      if (mounted.current) {
        enqueueSnackbar(
          t('Could not save the AI banner preference. Try again.'),
          {
            variant: 'error'
          }
        )
      }
    } finally {
      togglePending.current = false
      if (mounted.current) setPendingCollapse(undefined)
    }
  }

  async function handleAction(): Promise<void> {
    if (running.current || loading || invalidSession.current) return
    if (lookupError) {
      setLookupAttempt((attempt) => attempt + 1)
      return
    }
    running.current = true
    setBusy(true)
    setError(undefined)
    try {
      const auth = getFirebaseAuth()
      if (auth.currentUser?.uid !== accountId) await auth.authStateReady()
      if (!isCurrent()) return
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
        await router.push('/agents#setup')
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
        context: {
          expectedUserId: accountId,
          editorSnapshotWriteIds: [teamId]
        }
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

  const text = lookupError
    ? t('Could not check AI editing access. Try again.')
    : mode !== 'edit'
      ? t('Want an AI agent to help edit your journeys?')
      : !editor
        ? t(
            'Try the new AI editor. Create a published journey with AI editing on.'
          )
        : aiEnabled
          ? t('Try your AI agent on this journey.')
          : t('Turn on AI editing to let your agent work on this journey.')
  const action = lookupError
    ? t('Try again')
    : mode !== 'edit'
      ? t('Set up AI editing')
      : editor && !aiEnabled
        ? t('Open Journey Details')
        : t('Try now')
  if (sessionChanged) return null
  return (
    <Banner
      collapsed={collapsed}
      ref={setBannerElement}
      sx={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        maxHeight: '100%',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        gridTemplateRows: 'minmax(0, 1fr)',
        alignItems: 'end',
        columnGap: 1,
        pointerEvents: collapsed ? 'none' : 'auto',
        pt: 1,
        pb: (theme) =>
          `calc(${theme.spacing(1)} + env(safe-area-inset-bottom, 0px))`,
        pl: (theme) =>
          `max(${theme.spacing(2)}, env(safe-area-inset-left, 0px))`,
        pr: (theme) =>
          `max(${theme.spacing(2)}, env(safe-area-inset-right, 0px))`,
        zIndex: (theme) => theme.zIndex.modal - 1
      }}
    >
      <Box
        id={bannerId}
        hidden={collapsed}
        data-testid={collapsed ? undefined : 'AiSetupBanner'}
        sx={{
          gridColumn: 1,
          gridRow: 1,
          alignSelf: 'center',
          minHeight: 0,
          overflowY: 'auto'
        }}
      >
        {!collapsed && (
          <>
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
              <BannerAction
                variant="contained"
                size="small"
                disabled={
                  busy || loading || (mode === 'edit' && !editor && !activeTeam)
                }
                aria-busy={busy || loading}
                onClick={handleAction}
              >
                {busy || loading ? t('Loading...') : action}
              </BannerAction>
            </Stack>
            {error && <Alert severity="error">{error}</Alert>}
          </>
        )}
      </Box>
      <BannerToggle
        collapsed={collapsed}
        variant="circular"
        size="small"
        color="primary"
        aria-label={
          collapsed
            ? t('Expand AI setup banner')
            : t('Collapse AI setup banner')
        }
        aria-expanded={!collapsed}
        aria-controls={bannerId}
        aria-disabled={loadingPreference || pendingCollapse !== undefined}
        aria-busy={pendingCollapse !== undefined}
        onClick={handleToggleBanner}
        sx={{
          gridColumn: 2,
          gridRow: 1,
          pointerEvents: 'auto',
          fontWeight: 'bold',
          boxShadow: collapsed ? undefined : 'none'
        }}
      >
        {collapsed ? 'AI' : <CloseIcon fontSize="small" />}
      </BannerToggle>
    </Banner>
  )
}
