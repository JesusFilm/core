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
  currentOwner.current = userId
  const [page, setPage] = useState<ConnectionPage>()
  const [owner, setOwner] = useState<string>()
  const [selected, setSelected] = useState<Connection>()
  const [action, setAction] = useState<'renew' | 'access' | 'disconnect'>(
    'renew'
  )
  const [duration, setDuration] = useState('week')
  const [review, setReview] = useState<RenewalReview>()
  const [listBusy, setListBusy] = useState(false)
  const [error, setError] = useState(false)
  const [deleteError, setDeleteError] = useState(false)
  const [renewedExpiries, setRenewedExpiries] = useState<
    Record<string, string>
  >({})
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set())
  const [rowErrors, setRowErrors] = useState<Record<string, boolean>>({})
  const pendingRequests = useRef(new Map<string, symbol>())
  const rowRevisions = useRef(new Map<string, number>())
  const listRequest = useRef(0)
  const currentSelection = useRef<Connection>(undefined)
  const send = useAgentRequest(issuer)
  // List reads issue a new management cookie. Omit cookies during reconciliation
  // so the browser preserves the session and CSRF binding of other open reviews.
  const readConnections = useAgentRequest(issuer, 'omit')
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
      if (listBusy) {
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
  }, [userId, listBusy])

  useEffect(() => {
    const pending = pendingResume.current
    if (!pending) return
    if (pending.accountId !== userId) {
      pendingResume.current = undefined
      return
    }
    if (listBusy) return
    pendingResume.current = undefined
    if (
      document.visibilityState === 'hidden' ||
      readBannerSetupIntent(pending.accountId)?.attemptId !== pending.attemptId
    )
      return
    setResume((value) => value + 1)
  }, [userId, listBusy])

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
    const generation = lifecycle.current
    let cancelled = false
    const isCurrent = (): boolean =>
      !cancelled &&
      lifecycle.current === generation &&
      currentOwner.current === userId
    setPage(undefined)
    setSelected(undefined)
    setReview(undefined)
    setRenewedExpiries({})
    currentSelection.current = undefined
    pendingRequests.current.clear()
    rowRevisions.current.clear()
    setPendingIds(new Set())
    setRowErrors({})
    setError(false)
    setDeleteError(false)
    if (!userId) return
    setListBusy(true)
    void loadAgentConnections(send, undefined, isCurrent)
      .then(async ({ page: result, completed }) => {
        if (isCurrent()) {
          setPage(result)
          setOwner(userId)
          announceCompletion(completed)
          await returnHome(result, isCurrent)
        }
      })
      .catch(() => {
        if (isCurrent()) setError(true)
      })
      .finally(() => {
        if (isCurrent()) setListBusy(false)
      })
    return () => {
      cancelled = true
      lifecycle.current++
    }
  }, [send, userId, announceCompletion, returnHome, resume])

  useEffect(() => {
    function handleRouteChange(): void {
      lifecycle.current++
      currentSelection.current = undefined
      pendingRequests.current.clear()
      setPendingIds(new Set())
      setSelected(undefined)
      setReview(undefined)
      setListBusy(false)
    }
    router.events.on('routeChangeStart', handleRouteChange)
    return () => router.events.off('routeChangeStart', handleRouteChange)
  }, [router.events])

  const runRowRequest = useCallback(
    async <T,>(
      connection: Connection,
      operation: (isCurrent: () => boolean) => Promise<T>
    ): Promise<T> => {
      if (pendingRequests.current.has(connection.id))
        throw new Error('Connection request already pending')
      const generation = lifecycle.current
      const token = Symbol(connection.id)
      const isCurrent = (): boolean =>
        currentOwner.current === userId &&
        lifecycle.current === generation &&
        pendingRequests.current.get(connection.id) === token
      pendingRequests.current.set(connection.id, token)
      rowRevisions.current.set(
        connection.id,
        (rowRevisions.current.get(connection.id) ?? 0) + 1
      )
      setPendingIds(new Set(pendingRequests.current.keys()))
      setRowErrors((current) => ({ ...current, [connection.id]: false }))
      try {
        return await operation(isCurrent)
      } catch (error) {
        if (isCurrent())
          setRowErrors((current) => ({ ...current, [connection.id]: true }))
        throw error
      } finally {
        if (isCurrent()) {
          pendingRequests.current.delete(connection.id)
          rowRevisions.current.set(
            connection.id,
            (rowRevisions.current.get(connection.id) ?? 0) + 1
          )
          setPendingIds(new Set(pendingRequests.current.keys()))
        }
      }
    },
    [userId]
  )

  const reconcileConnection = useCallback(
    async (
      connection: Connection,
      isCurrent: () => boolean,
      version = connection.version
    ): Promise<void> => {
      const generation = lifecycle.current
      // Read through pagination without replacing the loaded list or its cursor.
      let after: string | null = null
      const cursors = new Set<string>()
      let authoritative: Connection | undefined
      do {
        const result: ConnectionPage = await readConnections(
          '',
          after ? { after } : {}
        )
        if (!isCurrent()) return
        authoritative = result.connections.find(
          ({ id }) => id === connection.id
        )
        after = result.nextCursor
        if (authoritative || !after) break
        if (cursors.has(after)) throw new Error('Connection list unavailable')
        cursors.add(after)
      } while (after)
      if (!isCurrent()) return
      if (authoritative && authoritative.version < version)
        throw new Error('Connection list is older than the mutation')
      setPage((current) => {
        if (
          currentOwner.current !== userId ||
          lifecycle.current !== generation ||
          !current
        )
          return current
        return {
          ...current,
          connections: current.connections.flatMap((row) => {
            if (row.id !== connection.id) return [row]
            if (authoritative)
              return [
                authoritative.version >= row.version ? authoritative : row
              ]
            return row.version > connection.version ? [row] : []
          })
        }
      })
    },
    [readConnections, userId]
  )

  const sendSelected = useCallback(
    async <T,>(path: string, body: unknown): Promise<T> => {
      if (!selected) throw new Error('Select a connection')
      return runRowRequest(selected, async (isCurrent) => {
        const result = await send<T & { version?: number }>(path, body)
        if (!isCurrent()) throw new Error('Connection request superseded')
        if (path.endsWith('/disconnect') || path.endsWith('/access-approve'))
          await reconcileConnection(selected, isCurrent, result.version)
        if (!isCurrent()) throw new Error('Connection request superseded')
        return result
      })
    },
    [selected, runRowRequest, send, reconcileConnection]
  )

  function closeSelection(connection: Connection): void {
    if (currentSelection.current !== connection) return
    currentSelection.current = undefined
    setSelected(undefined)
    setReview(undefined)
  }

  async function handleRefresh(after?: string): Promise<void> {
    if (listBusy) return
    const generation = lifecycle.current
    const request = ++listRequest.current
    const revisions = new Map(rowRevisions.current)
    setListBusy(true)
    setError(false)
    setDeleteError(false)
    currentSelection.current = undefined
    setSelected(undefined)
    setReview(undefined)
    try {
      const { page: result, completed } = await loadAgentConnections(
        send,
        after,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
      if (
        currentOwner.current !== userId ||
        lifecycle.current !== generation ||
        listRequest.current !== request
      )
        return
      setPage((current) => {
        const existing = new Map(
          current?.connections.map((row) => [row.id, row])
        )
        const changed = (id: string): boolean =>
          pendingRequests.current.has(id) ||
          rowRevisions.current.get(id) !== revisions.get(id)
        const connections = result.connections.flatMap((row) => {
          const previous = existing.get(row.id)
          if (changed(row.id)) return previous ? [previous] : []
          return [previous && previous.version > row.version ? previous : row]
        })
        const ids = new Set(connections.map(({ id }) => id))
        const retained = (current?.connections ?? []).filter(
          (row) => !ids.has(row.id) && (after || changed(row.id))
        )
        return {
          ...result,
          connections: after
            ? [...retained, ...connections]
            : [...connections, ...retained]
        }
      })
      setOwner(userId)
      announceCompletion(completed)
      await returnHome(
        result,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
    } catch {
      if (
        currentOwner.current !== userId ||
        lifecycle.current !== generation ||
        listRequest.current !== request
      )
        return
      setError(true)
      setPage(undefined)
    } finally {
      if (
        currentOwner.current === userId &&
        lifecycle.current === generation &&
        listRequest.current === request
      )
        setListBusy(false)
    }
  }
  async function handleName(
    connection: Connection,
    change: ConnectionNameChange
  ): Promise<boolean> {
    if (!page || listBusy || pendingRequests.current.has(connection.id))
      return false
    if (selected?.id === connection.id) closeSelection(selected)
    try {
      return await runRowRequest(connection, async (isCurrent) => {
        try {
          const result = await send<{ id: string; displayName: string | null }>(
            '/' + encodeURIComponent(connection.id) + '/name',
            {
              csrf: page.csrf,
              expectedVersion: connection.version,
              clientId: connection.clientId,
              ...change
            }
          )
          if (!isCurrent()) return false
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
          // ConnectionName keeps the entered value and reports naming failures.
          return false
        }
      })
    } catch {
      return false
    }
  }

  async function handleReview(): Promise<void> {
    if (!selected || !page || pendingRequests.current.has(selected.id)) return
    const connection = selected
    try {
      await runRowRequest(connection, async (isCurrent) => {
        const result = await send<RenewalReview>(
          '/' + encodeURIComponent(connection.id) + '/review',
          {
            csrf: page.csrf,
            expectedVersion: connection.version,
            clientId: connection.clientId,
            duration
          }
        )
        if (isCurrent() && currentSelection.current === connection)
          setReview(result)
      })
    } catch {
      if (currentSelection.current === connection) setReview(undefined)
    }
  }
  async function handleApprove(): Promise<void> {
    if (
      !selected ||
      !review ||
      !page ||
      pendingRequests.current.has(selected.id)
    )
      return
    const connection = selected
    try {
      await runRowRequest(connection, async (isCurrent) => {
        const result = await send<{ expiresAt: string; version?: number }>(
          '/' + encodeURIComponent(connection.id) + '/approve',
          {
            csrf: page.csrf,
            expectedVersion: review.version,
            clientId: connection.clientId,
            reviewToken: review.reviewToken
          }
        )
        if (!isCurrent()) return
        await reconcileConnection(connection, isCurrent, result.version)
        if (!isCurrent()) return
        setRenewedExpiries((current) => ({
          ...current,
          [connection.id]: result.expiresAt
        }))
        closeSelection(connection)
      })
    } catch {
      if (currentSelection.current === connection) setReview(undefined)
    }
  }

  async function handleDelete(connection: Connection): Promise<void> {
    if (
      !page ||
      listBusy ||
      pendingRequests.current.has(connection.id) ||
      connection.status !== 'disconnected'
    )
      return
    const index = page.connections.findIndex(({ id }) => id === connection.id)
    setDeleteError(false)
    try {
      await runRowRequest(connection, async (isCurrent) => {
        setPage(
          (current) =>
            current && {
              ...current,
              connections: current.connections.filter(
                ({ id }) => id !== connection.id
              )
            }
        )
        try {
          await send('/' + encodeURIComponent(connection.id) + '/delete', {
            csrf: page.csrf,
            expectedVersion: connection.version,
            clientId: connection.clientId
          })
        } catch (error) {
          if (isCurrent()) {
            setPage((current) => {
              if (
                !current ||
                current.connections.some(({ id }) => id === connection.id)
              )
                return current
              const connections = [...current.connections]
              connections.splice(index, 0, connection)
              return { ...current, connections }
            })
            setDeleteError(true)
          }
          throw error
        }
      })
    } catch {
      // The failed deletion is restored above without replacing other rows.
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
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Typography variant="h5" component="h2">
          {t('Your connections')}
        </Typography>
        <Button disabled={listBusy} onClick={() => handleRefresh()}>
          {t('Refresh connections')}
        </Button>
      </Stack>
      {listBusy && (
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
            <Card
              key={connection.id}
              variant="outlined"
              aria-busy={pendingIds.has(connection.id)}
            >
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
                        listBusy ||
                        pendingIds.has(connection.id) ||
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
                  {rowErrors[connection.id] &&
                    connection.status !== 'disconnected' &&
                    (selected?.id !== connection.id || action === 'renew') && (
                      <Alert severity="error">
                        {t(
                          'Connection details changed or are unavailable. Refresh and review again before approving.'
                        )}
                      </Alert>
                    )}
                  {renewedExpiries[connection.id] && (
                    <Alert severity="success">
                      {t(
                        'Connection renewed until {{expiry}}. Reconnect from your agent and choose this renewed connection to get new credentials.',
                        { expiry: renewedExpiries[connection.id] }
                      )}
                    </Alert>
                  )}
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
                          disabled={pendingIds.has(connection.id)}
                          csrf={page.csrf}
                          send={send}
                        />
                      )}

                    {connection.status === 'disconnected' && (
                      <Button
                        color="error"
                        disabled={listBusy || pendingIds.has(connection.id)}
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
                            listBusy ||
                            pendingIds.has(connection.id) ||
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
                            if (pendingRequests.current.has(connection.id))
                              return
                            currentSelection.current = connection
                            setSelected(connection)
                            setAction(nextAction)
                            setReview(undefined)
                            if (nextAction === 'renew') {
                              setDuration('week')
                              setRenewedExpiries((current) => {
                                const next = { ...current }
                                delete next[connection.id]
                                return next
                              })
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
              disabled={listBusy}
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
              pending={pendingIds.has(selected.id)}
              send={sendSelected}
              onClose={() => closeSelection(selected)}
              onComplete={async () => closeSelection(selected)}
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
                      disabled={listBusy || pendingIds.has(selected.id)}
                      onChange={(event) => setDuration(event.target.value)}
                    >
                      <MenuItem value="day">{t('One day')}</MenuItem>
                      <MenuItem value="week">{t('One week')}</MenuItem>
                      <MenuItem value="month">{t('One month')}</MenuItem>
                      <MenuItem value="year">{t('One year')}</MenuItem>
                    </Select>
                  </FormControl>
                  <Button
                    disabled={listBusy || pendingIds.has(selected.id)}
                    onClick={handleReview}
                  >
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
                    disabled={listBusy || pendingIds.has(selected.id)}
                    onClick={handleApprove}
                  >
                    {t('Approve renewal')}
                  </Button>
                  <Button
                    disabled={listBusy || pendingIds.has(selected.id)}
                    onClick={() => setReview(undefined)}
                  >
                    {t('Change duration')}
                  </Button>
                </>
              )}
              <Button
                disabled={listBusy || pendingIds.has(selected.id)}
                onClick={() => {
                  closeSelection(selected)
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
