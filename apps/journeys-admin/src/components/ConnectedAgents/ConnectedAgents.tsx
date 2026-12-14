import Accordion from '@mui/material/Accordion'
import AccordionDetails from '@mui/material/AccordionDetails'
import AccordionSummary from '@mui/material/AccordionSummary'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import FormControl from '@mui/material/FormControl'
import IconButton from '@mui/material/IconButton'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import { styled } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react'

import ArrowRefreshIcon from '@core/shared/ui/icons/ArrowRefresh6'
import ChevronDownIcon from '@core/shared/ui/icons/ChevronDown'
import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import {
  AgentSessionChanged,
  type AgentConnection as Connection,
  type AgentConnectionPage as ConnectionPage,
  loadAgentConnections,
  useAgentRequest
} from '../../libs/agentConnections'
import { useAuth } from '../../libs/auth'
import {
  clearBannerSetupIntent,
  readBannerSetupIntent
} from '../../libs/bannerSetupIntent'

import { ConnectionAccess } from './ConnectionAccess'
import { ConnectionMembership } from './ConnectionMembership'

interface RenewalReview {
  reviewToken: string
  duration: string
  previewExpiresAt: string
  previousExpiresAt: string
  version: number
}

const RefreshButton = styled(IconButton)({
  width: 40,
  height: 40,
  flexShrink: 0
})

export function ConnectedAgents({
  issuer
}: {
  issuer: string | null
}): ReactElement {
  const { user } = useAuth()
  const userId = user?.id
  const router = useRouter()
  const currentRouter = useRef(router)
  currentRouter.current = router
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const announced = useRef(new Set<string>())
  const currentOwner = useRef(userId)
  const lifecycle = useRef(0)
  currentOwner.current = userId
  const [page, setPage] = useState<ConnectionPage>()
  const [owner, setOwner] = useState<string>()
  const [selected, setSelected] = useState<Connection>()
  const [action, setAction] = useState<'renew' | 'access' | 'disconnect'>(
    'renew'
  )
  const [duration, setDuration] = useState('week')
  const [review, setReview] = useState<RenewalReview>()
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(false)
  const [deleteError, setDeleteError] = useState(false)
  const [renewedExpiry, setRenewedExpiry] = useState<string>()
  const send = useAgentRequest(issuer)
  const [resume, setResume] = useState(0)
  const pendingResume = useRef<{ accountId: string; attemptId: string }>(
    undefined
  )
  const returnHome = useCallback(
    async (result: ConnectionPage, isCurrent: () => boolean): Promise<void> => {
      if (!userId || !isCurrent()) return
      const intent = readBannerSetupIntent(userId)
      if (!intent) return
      const completion = await send<{ completed: boolean }>(
        '/banner-completion',
        {
          csrf: result.csrf,
          attemptId: intent.attemptId
        }
      ).catch(() => ({ completed: false }))
      if (
        !isCurrent() ||
        !completion.completed ||
        readBannerSetupIntent(userId)?.attemptId !== intent.attemptId
      )
        return
      clearBannerSetupIntent(userId, intent.attemptId)
      await currentRouter.current.replace('/')
    },
    [send, userId]
  )

  useEffect(() => {
    function handleResume(): void {
      if (!userId || document.visibilityState === 'hidden') return
      const intent = readBannerSetupIntent(userId)
      if (!intent) return
      if (busy) {
        pendingResume.current = intent
        return
      }
      setResume((value) => value + 1)
    }
    window.addEventListener('focus', handleResume)
    document.addEventListener('visibilitychange', handleResume)
    return () => {
      window.removeEventListener('focus', handleResume)
      document.removeEventListener('visibilitychange', handleResume)
    }
  }, [userId, busy])

  useEffect(() => {
    const pending = pendingResume.current
    if (!pending) return
    if (pending.accountId !== userId) {
      pendingResume.current = undefined
      return
    }
    if (busy) return
    pendingResume.current = undefined
    if (
      document.visibilityState === 'hidden' ||
      readBannerSetupIntent(pending.accountId)?.attemptId !== pending.attemptId
    )
      return
    setResume((value) => value + 1)
  }, [userId, busy])

  const announceCompletion = useCallback(
    (completed: string[]) => {
      const fresh = completed.filter(
        (id) => !announced.current.has(`${userId}:${id}`)
      )
      for (const id of fresh) announced.current.add(`${userId}:${id}`)
      if (fresh.length)
        enqueueSnackbar(t('Agent connected'), {
          variant: 'success',
          preventDuplicate: true,
          SnackbarProps: { role: 'status', 'aria-live': 'polite' }
        })
    },
    [enqueueSnackbar, t, userId]
  )

  useEffect(() => {
    setPage(undefined)
    setOwner(undefined)
  }, [send, userId])

  useEffect(() => {
    lifecycle.current++
    let cancelled = false
    setSelected(undefined)
    setReview(undefined)
    setRenewedExpiry(undefined)
    setError(false)
    setDeleteError(false)
    if (!userId) {
      setBusy(false)
      setRefreshing(false)
      return
    }
    setBusy(true)
    setRefreshing(true)
    void loadAgentConnections(send, undefined, () => !cancelled)
      .then(async ({ page: result, completed }) => {
        if (!cancelled) {
          setPage(result)
          setOwner(userId)
          announceCompletion(completed)
          await returnHome(
            result,
            () => !cancelled && currentOwner.current === userId
          )
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setError(true)
          if (error instanceof AgentSessionChanged) setPage(undefined)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBusy(false)
          setRefreshing(false)
        }
      })
    return () => {
      cancelled = true
      lifecycle.current++
    }
  }, [send, userId, announceCompletion, returnHome, resume])

  async function handleRefresh(
    after?: string,
    showRefresh = true
  ): Promise<void> {
    if (busy && showRefresh) return
    const generation = lifecycle.current
    setBusy(true)
    setRefreshing(showRefresh && !after)
    setError(false)
    setDeleteError(false)
    setSelected(undefined)
    setReview(undefined)
    try {
      const { page: result, completed } = await loadAgentConnections(
        send,
        after,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
      if (currentOwner.current !== userId || lifecycle.current !== generation)
        return
      setPage((current) => ({
        ...result,
        connections: after
          ? [...(current?.connections ?? []), ...result.connections]
          : result.connections
      }))
      setOwner(userId)
      announceCompletion(completed)
      await returnHome(
        result,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
    } catch (error) {
      if (currentOwner.current !== userId || lifecycle.current !== generation)
        return
      setError(true)
      if (error instanceof AgentSessionChanged) setPage(undefined)
    } finally {
      if (currentOwner.current === userId && lifecycle.current === generation) {
        setBusy(false)
        setRefreshing(false)
      }
    }
  }
  async function handleReview(): Promise<void> {
    if (!selected || !page) return
    setBusy(true)
    setError(false)
    setDeleteError(false)
    try {
      setReview(
        await send<RenewalReview>(
          `/${encodeURIComponent(selected.id)}/review`,
          {
            csrf: page.csrf,
            expectedVersion: selected.version,
            clientId: selected.clientId,
            duration
          }
        )
      )
    } catch {
      setError(true)
      setReview(undefined)
    } finally {
      setBusy(false)
    }
  }
  async function handleApprove(): Promise<void> {
    if (!selected || !review || !page) return
    setBusy(true)
    setError(false)
    setDeleteError(false)
    try {
      const result = await send<{ expiresAt: string }>(
        `/${encodeURIComponent(selected.id)}/approve`,
        {
          csrf: page.csrf,
          expectedVersion: review.version,
          clientId: selected.clientId,
          reviewToken: review.reviewToken
        }
      )
      setRenewedExpiry(result.expiresAt)
      await handleRefresh(undefined, false)
    } catch {
      setError(true)
      setReview(undefined)
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(connection: Connection): Promise<void> {
    if (!page || busy || connection.status !== 'disconnected') return
    const generation = lifecycle.current
    const previousPage = page
    setBusy(true)
    setDeleteError(false)
    setSelected(undefined)
    setReview(undefined)
    setPage({
      ...page,
      connections: page.connections.filter(({ id }) => id !== connection.id)
    })
    try {
      await send(`/${encodeURIComponent(connection.id)}/delete`, {
        csrf: page.csrf,
        expectedVersion: connection.version,
        clientId: connection.clientId
      })
    } catch {
      if (currentOwner.current !== userId || lifecycle.current !== generation)
        return
      setPage(previousPage)
      setDeleteError(true)
    } finally {
      if (currentOwner.current === userId && lifecycle.current === generation)
        setBusy(false)
    }
  }

  const statuses = {
    active: t('Active'),
    expired: t('Expired'),
    pending: t('Change pending'),
    disconnected: t('Disconnected')
  }
  return (
    <Stack spacing={3} sx={{ maxWidth: 800 }}>
      <Typography>
        {t(
          'These connections belong to your account. Existing Admin permissions always apply.'
        )}
      </Typography>
      {deleteError && (
        <Alert severity="error">
          {t('Could not delete the disconnected connection. Please try again.')}
        </Alert>
      )}
      {renewedExpiry && (
        <Alert severity="success">
          {t(
            'Connection renewed until {{expiry}}. Reconnect from your agent and choose this renewed connection to get new credentials.',
            { expiry: renewedExpiry }
          )}
        </Alert>
      )}
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Typography variant="h5" component="h2">
          {t('Your connections')}
        </Typography>
        <RefreshButton
          aria-label={t('Refresh connections')}
          disabled={busy || !userId}
          onClick={() => handleRefresh()}
        >
          {refreshing ? (
            <CircularProgress size={24} aria-label={t('Loading connections')} />
          ) : (
            <ArrowRefreshIcon />
          )}
        </RefreshButton>
      </Stack>
      {page && owner === userId && (
        <>
          {page.titlesUnavailable && (
            <Alert severity="warning">
              {t(
                'Journey titles are unavailable. You can still disconnect a connection.'
              )}
            </Alert>
          )}
          {page.connections.length === 0 && (
            <Typography>{t('You have no connected agents.')}</Typography>
          )}
          {page.connections.map((connection) => (
            <Card key={connection.id} variant="outlined">
              <CardContent>
                <Stack spacing={1}>
                  <Stack
                    direction="row"
                    spacing={2}
                    sx={{
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <Typography
                      variant="h6"
                      component="h3"
                      sx={{ overflowWrap: 'anywhere', minWidth: 0 }}
                    >
                      {t('Agent connection {{id}}', { id: connection.id })}
                    </Typography>
                    <Chip
                      label={statuses[connection.status]}
                      size="small"
                      color={
                        connection.status === 'active' ? 'success' : 'default'
                      }
                    />
                  </Stack>
                  <Typography>
                    {connection.mode === 'view'
                      ? t('View only')
                      : isDynamicPolicy(connection)
                        ? t('View and edit')
                        : t('View and edit drafts')}
                  </Typography>
                  <Typography>
                    {t('Expires at {{expiry}}', {
                      expiry: connection.expiresAt
                    })}
                  </Typography>
                  <Accordion disableGutters elevation={0}>
                    <AccordionSummary
                      expandIcon={<ChevronDownIcon />}
                      aria-controls={connection.id + '-details'}
                      id={connection.id + '-summary'}
                    >
                      <Typography>{t('Connection details')}</Typography>
                    </AccordionSummary>
                    <AccordionDetails id={connection.id + '-details'}>
                      <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
                        <Typography>
                          {t('Client: {{clientId}}', {
                            clientId: connection.clientId
                          })}
                        </Typography>
                        <Typography>
                          {t('Connection: {{id}}', { id: connection.id })}
                        </Typography>
                        {isDynamicPolicy(connection) && (
                          <>
                            <Typography>
                              {t(
                                'All current and future AI-enabled journeys within your Admin permissions. Membership updates do not change consent or expiry.'
                              )}
                            </Typography>
                            <Typography>
                              {t(
                                'This version supports reads and private previews; content and media changes are unavailable.'
                              )}
                            </Typography>
                          </>
                        )}
                        {connection.journeys.map((journey) => (
                          <Typography key={journey.id}>
                            {journey.title ??
                              t('Journey {{id}} is not currently accessible.', {
                                id: journey.id
                              })}
                          </Typography>
                        ))}
                      </Stack>
                    </AccordionDetails>
                  </Accordion>
                  {connection.change && (
                    <Typography>
                      {connection.change.status === 'pending'
                        ? t(
                            'Pending: new work is blocked while accepted operations settle. Refresh to check completion.'
                          )
                        : t('Change complete')}
                    </Typography>
                  )}
                  {connection.credentialsPending && (
                    <Typography>
                      {t(
                        'Reconnect from your agent to get new credentials for this connection.'
                      )}
                    </Typography>
                  )}
                  <Stack
                    direction="row"
                    useFlexGap
                    spacing={1}
                    sx={{ flexWrap: 'wrap', alignItems: 'flex-start' }}
                  >
                    {isDynamicPolicy(connection) &&
                      connection.status !== 'disconnected' &&
                      connection.status !== 'pending' && (
                        <ConnectionMembership
                          key={
                            connection.id +
                            ':' +
                            connection.version +
                            ':' +
                            page.csrf
                          }
                          connection={connection}
                          csrf={page.csrf}
                          send={send}
                        />
                      )}

                    {connection.status === 'disconnected' && (
                      <Button
                        color="error"
                        disabled={busy}
                        aria-label={t('Delete connection {{id}}', {
                          id: connection.id
                        })}
                        onClick={() => handleDelete(connection)}
                      >
                        {t('Delete')}
                      </Button>
                    )}
                    {(['access', 'renew', 'disconnect'] as const).map(
                      (nextAction) => (
                        <Button
                          key={nextAction}
                          color={
                            nextAction === 'disconnect' ? 'error' : 'primary'
                          }
                          disabled={
                            busy ||
                            connection.status === 'pending' ||
                            connection.status === 'disconnected'
                          }
                          aria-label={
                            nextAction === 'access'
                              ? t('Change access for connection {{id}}', {
                                  id: connection.id
                                })
                              : nextAction === 'renew'
                                ? t('Renew connection {{id}}', {
                                    id: connection.id
                                  })
                                : t('Disconnect connection {{id}}', {
                                    id: connection.id
                                  })
                          }
                          onClick={() => {
                            setSelected(connection)
                            setAction(nextAction)
                            setReview(undefined)
                            if (nextAction === 'renew') {
                              setDuration('week')
                              setRenewedExpiry(undefined)
                            }
                          }}
                        >
                          {nextAction === 'access'
                            ? t('Change access')
                            : nextAction === 'renew'
                              ? t('Renew')
                              : t('Disconnect')}
                        </Button>
                      )
                    )}
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          ))}
          {page.nextCursor && (
            <Button
              disabled={busy}
              onClick={() => handleRefresh(page.nextCursor!)}
            >
              {t('Load more connections')}
            </Button>
          )}
          {selected && action !== 'renew' && (
            <ConnectionAccess
              key={selected.id + page.csrf + action}
              connection={selected}
              csrf={page.csrf}
              disconnect={action === 'disconnect'}
              send={send}
              onClose={() => setSelected(undefined)}
              onComplete={() => handleRefresh(undefined, false)}
            />
          )}
          {selected && action === 'renew' && (
            <Stack spacing={2}>
              <Typography variant="h5">
                {t('Renew connection {{id}}', { id: selected.id })}
              </Typography>
              <Typography>
                {isDynamicPolicy(selected)
                  ? t(
                      'Renewal keeps the dynamic policy and access mode, including when no journeys are currently eligible. It does not reset retention or restart jobs.'
                    )
                  : t(
                      'Renewal keeps the selected journeys and access. It does not reset usage or retention, restore disconnected access or start unfinished jobs.'
                    )}
              </Typography>
              {!review ? (
                <>
                  <FormControl>
                    <InputLabel id="renewal-duration">
                      {t('Connection duration')}
                    </InputLabel>
                    <Select
                      labelId="renewal-duration"
                      label={t('Connection duration')}
                      value={duration}
                      disabled={busy}
                      onChange={(event) => setDuration(event.target.value)}
                    >
                      <MenuItem value="day">{t('One day')}</MenuItem>
                      <MenuItem value="week">{t('One week')}</MenuItem>
                      <MenuItem value="month">{t('One month')}</MenuItem>
                      <MenuItem value="year">{t('One year')}</MenuItem>
                    </Select>
                  </FormControl>
                  <Button disabled={busy} onClick={handleReview}>
                    {t('Review renewal')}
                  </Button>
                </>
              ) : (
                <>
                  <Typography>
                    {t(
                      'If approved now, access expires at {{expiry}}. The chosen duration starts when the server accepts your approval.',
                      { expiry: review.previewExpiresAt }
                    )}
                  </Typography>
                  {review.previewExpiresAt < review.previousExpiresAt && (
                    <Alert severity="warning">
                      {t(
                        'This duration shortens the current connection lifetime.'
                      )}
                    </Alert>
                  )}
                  <Typography>
                    {t(
                      'Approval retires the old credentials. Using or refreshing a connection never renews consent.'
                    )}
                  </Typography>
                  <Button
                    variant="contained"
                    disabled={busy}
                    onClick={handleApprove}
                  >
                    {t('Approve renewal')}
                  </Button>
                  <Button disabled={busy} onClick={() => setReview(undefined)}>
                    {t('Change duration')}
                  </Button>
                </>
              )}
              <Button
                disabled={busy}
                onClick={() => {
                  setSelected(undefined)
                  setReview(undefined)
                }}
              >
                {t('Cancel')}
              </Button>
            </Stack>
          )}
        </>
      )}
      {error && (
        <Alert severity="error">
          {t(
            'Connection details changed or are unavailable. Refresh and review again before approving.'
          )}
        </Alert>
      )}
    </Stack>
  )
}
