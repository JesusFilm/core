import Accordion from '@mui/material/Accordion'
import AccordionDetails from '@mui/material/AccordionDetails'
import AccordionSummary from '@mui/material/AccordionSummary'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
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
  AgentConnectionRequestError,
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
import { AiButton } from '../AiButton'

import {
  type AccessReview,
  type ConnectionChanges,
  ConnectionEdit,
  type EditReview,
  type SaveResult
} from './ConnectionEdit'
import { DisconnectConnectionDialog } from './DisconnectConnectionDialog'
import { formatConnectionExpiry } from './formatConnectionExpiry'

const RefreshButton = styled(IconButton)({
  width: 40,
  height: 40,
  flexShrink: 0
})

interface RowNotice {
  renewedExpiry?: string
  hasError?: boolean
}

type ConnectionList = ConnectionPage & {
  notices?: Record<string, RowNotice>
}

function replaceConnectionPage(
  current: ConnectionList | undefined,
  next: ConnectionPage
): ConnectionList {
  const previousRows = new Set(current?.connections)
  const unchangedIds = new Set(
    next.connections.filter((row) => previousRows.has(row)).map(({ id }) => id)
  )
  return {
    ...next,
    notices: Object.fromEntries(
      Object.entries(current?.notices ?? {}).filter(([id]) =>
        unchangedIds.has(id)
      )
    )
  }
}

function hasPendingChange(connection: Connection): boolean {
  return (
    (connection.status === 'pending' && !connection.credentialsPending) ||
    connection.change?.status === 'pending'
  )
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
  const [page, setPage] = useState<ConnectionList>()
  const [owner, setOwner] = useState<string>()
  const [selected, setSelected] = useState<Connection>()
  const [action, setAction] = useState<'edit' | 'disconnect'>('edit')
  const [listBusy, setListBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(false)
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set())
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
    setPage(undefined)
    setOwner(undefined)
  }, [send, userId])

  useEffect(() => {
    lifecycle.current++
    const generation = lifecycle.current
    let cancelled = false
    const isCurrent = (): boolean =>
      !cancelled &&
      lifecycle.current === generation &&
      currentOwner.current === userId
    setSelected(undefined)
    currentSelection.current = undefined
    pendingRequests.current.clear()
    rowRevisions.current.clear()
    setPendingIds(new Set())
    setError(false)
    if (!userId) {
      setListBusy(false)
      setRefreshing(false)
      return
    }
    setListBusy(true)
    setRefreshing(true)
    void loadAgentConnections(send, undefined, isCurrent)
      .then(async ({ page: result, completed }) => {
        if (isCurrent()) {
          setPage(result)
          setOwner(userId)
          announceCompletion(completed)
          await returnHome(result, isCurrent)
        }
      })
      .catch((error: unknown) => {
        if (isCurrent()) {
          setError(true)
          if (error instanceof AgentSessionChanged) setPage(undefined)
        }
      })
      .finally(() => {
        if (isCurrent()) {
          setListBusy(false)
          setRefreshing(false)
        }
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
      setListBusy(false)
      setRefreshing(false)
    }
    router.events.on('routeChangeStart', handleRouteChange)
    return () => router.events.off('routeChangeStart', handleRouteChange)
  }, [router.events])

  const runRowRequest = useCallback(
    async <T,>(
      connection: Connection,
      operation: (isCurrent: () => boolean) => Promise<T>
    ): Promise<T> => {
      if (
        hasPendingChange(connection) ||
        pendingRequests.current.has(connection.id)
      )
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
      function setRowError(hasError: boolean): void {
        setPage((current) => {
          if (
            !current ||
            currentOwner.current !== userId ||
            lifecycle.current !== generation
          )
            return current
          return {
            ...current,
            notices: {
              ...current.notices,
              [connection.id]: { ...current.notices?.[connection.id], hasError }
            }
          }
        })
      }
      setRowError(false)
      try {
        return await operation(isCurrent)
      } catch (error) {
        if (isCurrent()) setRowError(true)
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
        return replaceConnectionPage(current, {
          ...current,
          connections: current.connections.flatMap((row) => {
            if (row.id !== connection.id) return [row]
            if (authoritative)
              return [
                authoritative.version >= row.version ? authoritative : row
              ]
            return row.version > connection.version ? [row] : []
          })
        })
      })
    },
    [readConnections, userId]
  )

  const sendSelected = useCallback(
    async <T,>(path: string, body: unknown): Promise<T> => {
      if (!selected) throw new Error('Select a connection')
      return runRowRequest(selected, async (isCurrent) => {
        const generation = lifecycle.current
        const result = await send<
          T & { status?: string; version?: number; changeId?: string }
        >(path, body)
        if (!isCurrent()) throw new Error('Connection request superseded')
        const { status, version, changeId } = result
        const pendingChange =
          status === 'pending' && changeId !== undefined
            ? ({ id: changeId, kind: 'disconnect', status: 'pending' } as const)
            : undefined
        if (
          version !== undefined &&
          (status === 'complete' || pendingChange !== undefined)
        ) {
          setPage((current) => {
            if (
              !current ||
              currentOwner.current !== userId ||
              lifecycle.current !== generation
            )
              return current
            return replaceConnectionPage(current, {
              ...current,
              connections: current.connections.flatMap((row) => {
                if (row.id !== selected.id || row.version > version)
                  return [row]
                if (status === 'complete') return []
                return [
                  {
                    ...row,
                    status: 'pending' as const,
                    version,
                    change: pendingChange
                  }
                ]
              })
            })
          })
        } else {
          await reconcileConnection(selected, isCurrent, result.version)
        }
        if (!isCurrent()) throw new Error('Connection request superseded')
        return result
      })
    },
    [selected, runRowRequest, send, reconcileConnection, userId]
  )

  function closeSelection(connection: Connection): void {
    if (currentSelection.current !== connection) return
    currentSelection.current = undefined
    setSelected(undefined)
  }

  async function handleRefresh(after?: string): Promise<void> {
    if (listBusy) return
    const generation = lifecycle.current
    const request = ++listRequest.current
    const revisions = new Map(rowRevisions.current)
    setListBusy(true)
    setRefreshing(!after)
    setError(false)
    currentSelection.current = undefined
    setSelected(undefined)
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
        return replaceConnectionPage(current, {
          ...result,
          connections: after
            ? [...retained, ...connections]
            : [...connections, ...retained]
        })
      })
      setOwner(userId)
      announceCompletion(completed)
      await returnHome(
        result,
        () =>
          currentOwner.current === userId && lifecycle.current === generation
      )
    } catch (error) {
      if (
        currentOwner.current !== userId ||
        lifecycle.current !== generation ||
        listRequest.current !== request
      )
        return
      setError(true)
      if (error instanceof AgentSessionChanged) setPage(undefined)
    } finally {
      if (
        currentOwner.current === userId &&
        lifecycle.current === generation &&
        listRequest.current === request
      ) {
        setListBusy(false)
        setRefreshing(false)
      }
    }
  }
  async function reviewChanges(
    connection: Connection,
    csrf: string,
    changes: ConnectionChanges
  ): Promise<EditReview> {
    return runRowRequest(connection, async (isCurrent) => {
      const path = `/${encodeURIComponent(connection.id)}`
      const binding = {
        csrf,
        expectedVersion: connection.version,
        clientId: connection.clientId
      }
      let renewal: EditReview['renewal']
      let renewalDeferred = false
      if (changes.duration) {
        try {
          renewal = await send<NonNullable<EditReview['renewal']>>(
            `${path}/review`,
            {
              ...binding,
              duration: changes.duration
            }
          )
        } catch (error) {
          const access = changes.access
          const reducesFixedAccess =
            !isDynamicPolicy(connection) &&
            access != null &&
            (access.mode === 'view' || connection.mode === 'edit') &&
            access.journeyIds.every((id) =>
              connection.journeys.some((journey) => journey.id === id)
            )
          if (
            !(error instanceof AgentConnectionRequestError) ||
            error.status !== 403 ||
            !reducesFixedAccess
          )
            throw error
          // A fixed connection with stale permissions can reduce access before
          // it can be renewed. The access change may still be pending on Save.
          renewalDeferred = true
        }
      }
      if (!isCurrent() || currentSelection.current?.id !== connection.id)
        throw new Error('Connection request superseded')
      const access = changes.access
        ? await send<AccessReview>(`${path}/access-review`, {
            ...binding,
            ...changes.access
          })
        : undefined
      if (!isCurrent() || currentSelection.current?.id !== connection.id)
        throw new Error('Connection request superseded')
      return { access, renewal, renewalDeferred }
    })
  }

  async function saveChanges(
    connection: Connection,
    csrf: string,
    changes: ConnectionChanges,
    review: EditReview
  ): Promise<SaveResult> {
    const generation = lifecycle.current
    const saved: SaveResult = {}
    let version = connection.version
    let renewedUntil: string | undefined
    const path = `/${encodeURIComponent(connection.id)}`
    const binding = { csrf, clientId: connection.clientId }
    try {
      await runRowRequest(connection, async (isCurrent) => {
        if (
          (changes.duration &&
            !review.renewalDeferred &&
            review.renewal?.version !== version) ||
          (changes.access && review.access?.version !== version)
        )
          throw new Error('Connection review changed')
        try {
          if (changes.displayName !== undefined) {
            const name = await send<{ displayName: string | null }>(
              `${path}/name`,
              {
                ...binding,
                expectedVersion: version,
                ...(changes.displayName === null
                  ? { operation: 'reset' }
                  : { operation: 'rename', name: changes.displayName })
              }
            )
            if (!isCurrent()) return
            saved.nameSaved = true
            setPage(
              (current) =>
                current && {
                  ...current,
                  connections: current.connections.map((row) =>
                    row.id === connection.id
                      ? { ...row, displayName: name.displayName }
                      : row
                  )
                }
            )
          }
          if (changes.duration && review.renewal) {
            const renewal = await send<{ expiresAt: string; version: number }>(
              `${path}/approve`,
              {
                ...binding,
                expectedVersion: version,
                reviewToken: review.renewal.reviewToken
              }
            )
            if (!isCurrent()) return
            saved.renewed = true
            version = renewal.version ?? version
            renewedUntil = renewal.expiresAt
          }
          if (changes.access && review.access) {
            // Renewal changes the version that binds an access review. Reissue
            // the review and approve only the same scope the owner saw.
            let access = review.access
            if (version !== access.version) {
              access = await send<AccessReview>(`${path}/access-review`, {
                ...binding,
                expectedVersion: version,
                ...changes.access
              })
              if (!isCurrent()) return
              const previousIds = review.access.journeys
                .map(({ id }) => id)
                .sort()
              const freshIds = access.journeys.map(({ id }) => id).sort()
              if (
                access.mode !== review.access.mode ||
                access.version !== version ||
                JSON.stringify(freshIds) !== JSON.stringify(previousIds)
              )
                throw new Error('Connection review changed')
            }
            const approval = await send<{ version: number }>(
              `${path}/access-approve`,
              {
                ...binding,
                expectedVersion: access.version,
                reviewToken: access.reviewToken
              }
            )
            if (!isCurrent()) return
            saved.accessSaved = true
            version = approval.version ?? version
          }
        } finally {
          if (isCurrent() && (saved.renewed || saved.accessSaved)) {
            await reconcileConnection(connection, isCurrent, version)
            if (isCurrent() && renewedUntil) {
              const expiry = renewedUntil
              setPage((current) => {
                if (
                  !current ||
                  currentOwner.current !== userId ||
                  lifecycle.current !== generation
                )
                  return current
                return {
                  ...current,
                  notices: {
                    ...current.notices,
                    [connection.id]: {
                      ...current.notices?.[connection.id],
                      renewedExpiry: expiry
                    }
                  }
                }
              })
            }
          }
        }
        if (isCurrent() && currentSelection.current?.id === connection.id)
          closeSelection(currentSelection.current)
      })
      return saved
    } catch {
      return { ...saved, failed: true }
    }
  }

  function isConnectionPending(connection: Connection): boolean {
    return pendingIds.has(connection.id) || hasPendingChange(connection)
  }
  const selectedRow =
    page?.connections.find(({ id }) => id === selected?.id) ?? selected
  const selectedPending = selectedRow ? isConnectionPending(selectedRow) : false

  function defaultConnectionLabel(connection: Connection): string {
    return (
      connection.clientName ??
      t('Agent connection {{id}}', { id: connection.id.slice(0, 8) })
    )
  }

  function formatExpiry(expiry: string): string {
    return formatConnectionExpiry(expiry, router.locale)
  }

  function selectConnection(
    connection: Connection,
    nextAction: 'edit' | 'disconnect'
  ): void {
    if (
      listBusy ||
      hasPendingChange(connection) ||
      connection.status === 'disconnected' ||
      pendingRequests.current.has(connection.id)
    )
      return
    currentSelection.current = connection
    setSelected(connection)
    setAction(nextAction)
  }

  const statuses = {
    active: t('Active'),
    expired: t('Expired'),
    pending: t('Change pending'),
    disconnected: t('Disconnected')
  }
  return (
    <Stack spacing={3} sx={{ px: '24px', py: 6 }}>
      <Stack spacing={1}>
        <Typography>
          {t(
            'These connections belong to your account. Existing Admin permissions always apply.'
          )}
        </Typography>
        <Typography>
          {t(
            'Officially supported connectors are ChatGPT (web and desktop), Codex (CLI and desktop), Claude (web, desktop and mobile), and Claude Code.'
          )}
        </Typography>
      </Stack>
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
          disabled={listBusy || !userId}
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
            <Card
              key={connection.id}
              variant="outlined"
              aria-busy={isConnectionPending(connection)}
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
                    <Typography
                      variant="h6"
                      component="h3"
                      sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
                    >
                      {connection.displayName ??
                        defaultConnectionLabel(connection)}
                    </Typography>
                    <Chip
                      label={
                        connection.status === 'pending' &&
                        connection.credentialsPending &&
                        connection.change?.status !== 'pending'
                          ? t('Pending')
                          : statuses[connection.status]
                      }
                      size="small"
                      color={
                        connection.status === 'active' ? 'success' : 'default'
                      }
                    />
                  </Stack>
                  {page.notices?.[connection.id]?.hasError &&
                    connection.status !== 'disconnected' &&
                    selected?.id !== connection.id && (
                      <Alert severity="error">
                        {t(
                          'Connection details changed or are unavailable. Refresh and review again before approving.'
                        )}
                      </Alert>
                    )}
                  {page.notices?.[connection.id]?.renewedExpiry &&
                    connection.credentialsPending &&
                    connection.status === 'pending' &&
                    page.notices[connection.id].renewedExpiry ===
                      connection.expiresAt && (
                      <Alert severity="success">
                        {t(
                          'Connection renewed until {{expiry}}. Reconnect from your agent and choose this renewed connection to get new credentials.',
                          { expiry: formatExpiry(connection.expiresAt) }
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
                  <Typography component="time" dateTime={connection.expiresAt}>
                    {connection.status === 'expired'
                      ? t('Expired at {{expiry}}', {
                          expiry: formatExpiry(connection.expiresAt)
                        })
                      : t('Expires at {{expiry}}', {
                          expiry: formatExpiry(connection.expiresAt)
                        })}
                  </Typography>
                  <Accordion disableGutters elevation={0}>
                    <AccordionSummary
                      expandIcon={<ChevronDownIcon />}
                      sx={{ px: 0 }}
                      aria-controls={connection.id + '-details'}
                      id={connection.id + '-summary'}
                    >
                      <Typography>{t('Connection details')}</Typography>
                    </AccordionSummary>
                    <AccordionDetails sx={{ px: 0 }}>
                      <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
                        <Typography>
                          {t('Client: {{clientId}}', {
                            clientId: connection.clientId
                          })}
                        </Typography>
                        <Typography>
                          {t('Connection: {{id}}', { id: connection.id })}
                        </Typography>
                        <Typography>
                          {isDynamicPolicy(connection)
                            ? t(
                                'All current and future AI-enabled journeys you can access under your existing Admin permissions. Your approved access level and connection expiry still apply.'
                              )
                            : t(
                                'Only the journeys selected when you approved this connection, subject to your existing Admin permissions. Your approved access level and connection expiry still apply.'
                              )}
                        </Typography>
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
                    {(['edit', 'disconnect'] as const).map((nextAction) => (
                      <AiButton
                        key={nextAction}
                        sx={{
                          ...(nextAction === 'edit' && {
                            justifyContent: 'flex-start',
                            minWidth: 44,
                            px: 0
                          })
                        }}
                        aria-haspopup={
                          nextAction === 'edit' ? 'dialog' : undefined
                        }
                        disabled={
                          listBusy ||
                          isConnectionPending(connection) ||
                          connection.status === 'disconnected'
                        }
                        aria-label={
                          nextAction === 'edit'
                            ? t('Edit connection {{id}}', {
                                id: connection.id
                              })
                            : t('Disconnect connection {{id}}', {
                                id: connection.id
                              })
                        }
                        onClick={() => selectConnection(connection, nextAction)}
                      >
                        {nextAction === 'edit' ? t('Edit') : t('Disconnect')}
                      </AiButton>
                    ))}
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
          {selected && action === 'disconnect' && (
            <DisconnectConnectionDialog
              key={selected.id + page.csrf + action}
              connection={selected}
              defaultLabel={defaultConnectionLabel(selected)}
              csrf={page.csrf}
              pending={selectedPending}
              send={sendSelected}
              onClose={() => closeSelection(selected)}
              onComplete={() => closeSelection(selected)}
            />
          )}
          {selected && selectedRow && action === 'edit' && (
            <ConnectionEdit
              key={selected.id + page.csrf}
              connection={selectedRow}
              defaultLabel={defaultConnectionLabel(selectedRow)}
              busy={listBusy || selectedPending}
              send={send}
              csrf={page.csrf}
              onReview={(changes) =>
                reviewChanges(selectedRow, page.csrf, changes)
              }
              onSave={(changes, review) =>
                saveChanges(selectedRow, page.csrf, changes, review)
              }
              onClose={() => closeSelection(selected)}
            />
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
