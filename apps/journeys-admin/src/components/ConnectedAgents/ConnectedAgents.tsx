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
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react'

import ChevronDownIcon from '@core/shared/ui/icons/ChevronDown'
import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import {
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
import { ConnectionName, type ConnectionNameChange } from './ConnectionName'

interface RenewalReview {
  reviewToken: string
  duration: string
  previewExpiresAt: string
  previousExpiresAt: string
  version: number
}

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
  const pendingNames = useRef(new Set<string>())
  const nameRevision = useRef(0)
  const nameRevisions = useRef(new Map<string, number>())
  const [naming, setNaming] = useState(new Set<string>())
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
    lifecycle.current++
    pendingNames.current.clear()
    nameRevisions.current.clear()
    setNaming(new Set())
    let cancelled = false
    setPage(undefined)
    setSelected(undefined)
    setReview(undefined)
    setRenewedExpiry(undefined)
    setError(false)
    setDeleteError(false)
    if (!userId) return
    setBusy(true)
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
      .catch(() => {
        if (!cancelled) setError(true)
      })
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
      lifecycle.current++
    }
  }, [send, userId, announceCompletion, returnHome, resume])

  async function handleRefresh(after?: string): Promise<void> {
    const generation = lifecycle.current
    const revision = nameRevision.current
    setBusy(true)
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
          : result.connections.map((connection) => {
              if ((nameRevisions.current.get(connection.id) ?? 0) <= revision)
                return connection
              const latest = current?.connections.find(
                ({ id }) => id === connection.id
              )
              return latest
                ? { ...connection, displayName: latest.displayName }
                : connection
            })
      }))
      setOwner(userId)
      announceCompletion(completed)
      await returnHome(
        result,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
    } catch {
      if (currentOwner.current !== userId || lifecycle.current !== generation)
        return
      setError(true)
      setPage(undefined)
    } finally {
      if (currentOwner.current === userId && lifecycle.current === generation)
        setBusy(false)
    }
  }
  async function handleName(
    connection: Connection,
    change: ConnectionNameChange
  ): Promise<boolean> {
    if (!page || busy || pendingNames.current.has(connection.id)) return false
    const generation = lifecycle.current
    pendingNames.current.add(connection.id)
    setNaming(new Set(pendingNames.current))
    if (selected?.id === connection.id) {
      setSelected(undefined)
      setReview(undefined)
    }
    try {
      const result = await send<{ id: string; displayName: string | null }>(
        `/${encodeURIComponent(connection.id)}/name`,
        {
          csrf: page.csrf,
          expectedVersion: connection.version,
          clientId: connection.clientId,
          ...change
        }
      )
      if (currentOwner.current !== userId || lifecycle.current !== generation)
        return false
      nameRevisions.current.set(connection.id, ++nameRevision.current)
      setPage(
        (current) =>
          current && {
            ...current,
            connections: current.connections.map((row) =>
              row.id === connection.id
                ? { ...row, displayName: result.displayName }
                : row
            )
          }
      )
      return true
    } catch {
      return false
    } finally {
      if (currentOwner.current === userId && lifecycle.current === generation) {
        pendingNames.current.delete(connection.id)
        setNaming(new Set(pendingNames.current))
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
      await handleRefresh()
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
    const connectionIndex = page.connections.findIndex(
      ({ id }) => id === connection.id
    )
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
      setPage((current) => {
        if (
          !current ||
          current.connections.some(({ id }) => id === connection.id)
        )
          return current
        return {
          ...current,
          connections: [
            ...current.connections.slice(0, connectionIndex),
            connection,
            ...current.connections.slice(connectionIndex)
          ]
        }
      })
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
      {error && (
        <Alert severity="error">
          {t(
            'Connection details changed or are unavailable. Refresh and review again before approving.'
          )}
        </Alert>
      )}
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
        <Button disabled={busy} onClick={() => handleRefresh()}>
          {t('Refresh connections')}
        </Button>
      </Stack>
      {busy && (
        <CircularProgress size={24} aria-label={t('Loading connections')} />
      )}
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
                    <ConnectionName
                      connection={connection}
                      disabled={
                        busy ||
                        naming.has(connection.id) ||
                        connection.status === 'pending' ||
                        connection.status === 'disconnected'
                      }
                      onSave={(change) => handleName(connection, change)}
                    />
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
                            naming.has(connection.id) ||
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
              onComplete={() => handleRefresh()}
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
    </Stack>
  )
}
