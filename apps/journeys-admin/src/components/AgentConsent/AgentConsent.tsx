import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import FormControl from '@mui/material/FormControl'
import FormControlLabel from '@mui/material/FormControlLabel'
import FormGroup from '@mui/material/FormGroup'
import FormLabel from '@mui/material/FormLabel'
import MenuItem from '@mui/material/MenuItem'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useEffect, useRef, useState } from 'react'
import { z } from 'zod'

import { dynamicPolicy, isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import { agentOAuthPath } from '../../libs/agentIssuer'
import { useAuth } from '../../libs/auth'
import { getFirebaseAuth } from '../../libs/auth/firebase'
import { formatConnectionExpiry } from '../ConnectedAgents/formatConnectionExpiry'

const detailsSchema = z.object({
  policy: z.literal(dynamicPolicy.policy).optional(),
  policyVersion: z.literal(dynamicPolicy.policyVersion).optional(),
  clientName: z.string(),
  clientId: z.string().min(1),
  redirectUri: z.string().url(),
  csrf: z.string().min(1),
  canRequestEdit: z.boolean(),
  journeys: z.array(
    z.object({ id: z.string(), title: z.string(), canEdit: z.boolean() })
  ),
  reconnectableConnections: z
    .array(
      z.object({
        id: z.string(),
        version: z.number().int(),
        journeyIds: z.array(z.string()),
        mode: z.enum(['view', 'edit']),
        expiresAt: z.string().datetime()
      })
    )
    .optional()
})
const reviewSchema = z.object({
  policy: z.literal(dynamicPolicy.policy).optional(),
  policyVersion: z.literal(dynamicPolicy.policyVersion).optional(),
  reconnect: z.boolean().optional(),
  reviewToken: z.string().min(1),
  expiresAt: z.string().datetime(),
  mode: z.enum(['view', 'edit']),
  duration: z.string(),
  journeyIds: z.array(z.string())
})
type ConsentDetails = z.infer<typeof detailsSchema>
type ConsentReview = z.infer<typeof reviewSchema>
const recoverySchema = z.enum([
  'retry',
  'identity_refresh_required',
  'sign_in_required',
  'verification_required',
  'interaction_invalid'
])
type Recovery = z.infer<typeof recoverySchema> | 'decision_unknown'
class RequestFailure extends Error {
  constructor(readonly recovery: Recovery) {
    super('Consent request failed')
  }
}

export interface AgentConsentProps {
  issuer: string
  interaction: string
}

export function AgentConsent({
  issuer,
  interaction
}: AgentConsentProps): ReactElement {
  const { user } = useAuth()
  return (
    <ConsentSession
      key={JSON.stringify([issuer, interaction, user?.id])}
      issuer={issuer}
      interaction={interaction}
      userId={user?.id}
    />
  )
}

function ConsentSession({
  issuer,
  interaction,
  userId
}: AgentConsentProps & { userId?: string }): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { locale } = useRouter()
  const [details, setDetails] = useState<ConsentDetails>()
  const [selected, setSelected] = useState<string[]>([])
  const [mode, setMode] = useState<'view' | 'edit'>('edit')
  const [duration, setDuration] = useState('week')
  const [review, setReview] = useState<ConsentReview>()
  const [reconnect, setReconnect] =
    useState<NonNullable<ConsentDetails['reconnectableConnections']>[number]>()
  const [error, setError] = useState<Recovery>()
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | undefined>(undefined)
  const binding = useRef<{ clientId: string; redirectUri: string } | undefined>(
    undefined
  )
  const mounted = useRef(false)
  const signingIn = useRef(false)

  function isCurrent(request: AbortController): boolean {
    return pending.current === request && !request.signal.aborted
  }
  function assertCurrent(request: AbortController): void {
    if (!isCurrent(request)) throw new Error('Stale consent request')
    if (!userId || getFirebaseAuth().currentUser?.uid !== userId)
      throw new RequestFailure('sign_in_required')
  }
  function begin(): AbortController | undefined {
    if (pending.current && !pending.current.signal.aborted) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError(undefined)
    return request
  }
  function finish(request: AbortController): void {
    if (!isCurrent(request)) return
    request.abort()
    setBusy(false)
  }
  function fail(error: unknown): void {
    setReview(undefined)
    setError(error instanceof RequestFailure ? error.recovery : 'retry')
  }

  async function send(
    step: string,
    body: unknown,
    request: AbortController,
    allowRefresh = false
  ): Promise<unknown> {
    const auth = getFirebaseAuth()
    await auth.authStateReady()
    assertCurrent(request)
    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string | undefined
      try {
        token = await auth.currentUser?.getIdToken(attempt === 1)
      } catch {
        throw new RequestFailure('sign_in_required')
      }
      assertCurrent(request)
      if (!token) throw new RequestFailure('sign_in_required')
      const response = await fetch(
        `${agentOAuthPath}/interaction/${encodeURIComponent(interaction)}/${step}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          signal: request.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        }
      )
      assertCurrent(request)
      const result: unknown = await response.json().catch(() => undefined)
      assertCurrent(request)
      if (response.ok) return result
      const outcome = z.object({ recovery: recoverySchema }).safeParse(result)
      const recovery = outcome.success
        ? outcome.data.recovery
        : response.status === 401
          ? 'sign_in_required'
          : response.status === 410
            ? 'interaction_invalid'
            : 'retry'
      if (
        recovery === 'identity_refresh_required' &&
        allowRefresh &&
        attempt === 0
      )
        continue
      throw new RequestFailure(
        recovery === 'identity_refresh_required' && allowRefresh
          ? 'sign_in_required'
          : recovery
      )
    }
    throw new RequestFailure('sign_in_required')
  }

  async function handleRetry(): Promise<void> {
    const request = begin()
    if (!request) return
    setReview(undefined)
    setDetails(undefined)
    try {
      const result = detailsSchema.parse(
        await send('details', {}, request, true)
      )
      assertCurrent(request)
      if (
        binding.current &&
        (binding.current.clientId !== result.clientId ||
          binding.current.redirectUri !== result.redirectUri)
      )
        throw new RequestFailure('interaction_invalid')
      binding.current = result
      setDetails(result)
      const allowedMode = result.canRequestEdit ? mode : 'view'
      setMode(allowedMode)
      // Retain only the user's existing choices. Never select new journeys on reload.
      setSelected((current) =>
        current.filter((id) =>
          result.journeys.some(
            (journey) =>
              journey.id === id && (allowedMode === 'view' || journey.canEdit)
          )
        )
      )
    } catch (error) {
      if (isCurrent(request)) fail(error)
    } finally {
      finish(request)
    }
  }

  useEffect(() => {
    mounted.current = true
    if (userId) void handleRetry()
    else setError('sign_in_required')
    const unsubscribe = onAuthStateChanged(
      getFirebaseAuth(),
      (firebaseUser) => {
        if (firebaseUser?.uid === userId && userId) return
        pending.current?.abort()
        setDetails(undefined)
        setReview(undefined)
        setSelected([])
        setReconnect(undefined)
        if (!signingIn.current) setBusy(false)
        setError('sign_in_required')
      }
    )
    return () => {
      mounted.current = false
      pending.current?.abort()
      unsubscribe()
    }
    // The keyed session remounts when the identity or transaction changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleReview(): Promise<void> {
    if (!details) return
    const request = begin()
    if (!request) return
    setReview(undefined)
    try {
      const result = reviewSchema.parse(
        await send(
          'review',
          {
            csrf: details.csrf,
            ...(isDynamicPolicy(details) ? dynamicPolicy : {}),
            journeyIds: selected,
            mode,
            duration,
            ...(reconnect
              ? {
                  connectionId: reconnect.id,
                  expectedVersion: reconnect.version
                }
              : {})
          },
          request
        )
      )
      assertCurrent(request)
      if (
        (isDynamicPolicy(details) && !isDynamicPolicy(result)) ||
        result.mode !== mode ||
        result.duration !== duration ||
        result.journeyIds.length !== selected.length ||
        new Set(result.journeyIds).size !== selected.length ||
        !result.journeyIds.every((id) => selected.includes(id)) ||
        Boolean(result.reconnect) !== Boolean(reconnect) ||
        (reconnect && result.expiresAt !== reconnect.expiresAt)
      )
        throw new RequestFailure('interaction_invalid')
      setReview(result)
    } catch (error) {
      if (isCurrent(request)) {
        setDetails(undefined)
        fail(error)
      }
    } finally {
      finish(request)
    }
  }

  async function handleDecision(decision: 'approve' | 'deny'): Promise<void> {
    if (!details || (decision === 'approve' && !review)) return
    const request = begin()
    if (!request) return
    try {
      const result = z.object({ redirectUrl: z.string().url() }).parse(
        await send(
          'decision',
          {
            csrf: details.csrf,
            reviewToken: review?.reviewToken,
            decision
          },
          request
        )
      )
      assertCurrent(request)
      const redirect = new URL(result.redirectUrl)
      // The issuer resumes this exact interaction before it sends the registered callback.
      if (
        redirect.origin !== issuer ||
        redirect.username ||
        redirect.password ||
        redirect.hash ||
        redirect.pathname !== `/auth/${encodeURIComponent(interaction)}` ||
        redirect.search
      )
        throw new RequestFailure('interaction_invalid')
      window.location.assign(`${agentOAuthPath}${redirect.pathname}`)
    } catch (error) {
      if (isCurrent(request)) {
        setDetails(undefined)
        setReview(undefined)
        const recovery =
          error instanceof RequestFailure ? error.recovery : undefined
        setError(
          recovery === 'verification_required'
            ? recovery
            : recovery === 'sign_in_required' ||
                recovery === 'identity_refresh_required'
              ? 'sign_in_required'
              : 'decision_unknown'
        )
        finish(request)
      }
    }
  }

  async function handleSignIn(): Promise<void> {
    if (signingIn.current) return
    const request = begin()
    if (!request) return
    signingIn.current = true
    setDetails(undefined)
    setReview(undefined)
    try {
      await signOut(getFirebaseAuth())
      const response = await fetch('/api/logout', {
        method: 'GET',
        cache: 'no-store'
      })
      if (!response.ok) throw new Error('Sign out failed')
      if (!mounted.current) return
      const returnPath = `/agents/connect?interaction=${encodeURIComponent(interaction)}`
      window.location.assign(
        `/users/sign-in?redirect=${encodeURIComponent(returnPath)}`
      )
    } catch {
      if (!mounted.current) return
      signingIn.current = false
      setError('sign_in_required')
      setBusy(false)
      request.abort()
    }
  }

  return (
    <Stack spacing={3} sx={{ maxWidth: 640 }}>
      <Typography variant="h4">{t('Connect an agent')}</Typography>
      {error && (
        <Alert severity="error">
          {error === 'decision_unknown'
            ? t(
                'The connection result could not be confirmed. Restart connection from your agent before trying again.'
              )
            : error === 'interaction_invalid'
              ? t(
                  'This connection request is no longer valid. Restart connection from your agent.'
                )
              : error === 'verification_required'
                ? t(
                    'Verify your email and sign in again to continue connecting your agent.'
                  )
                : error === 'sign_in_required'
                  ? t('Sign in again to continue connecting your agent.')
                  : t(
                      'Connection details could not be loaded. Retry to review your connection. Nothing will be approved automatically.'
                    )}
        </Alert>
      )}
      {(error === 'retry' || error === 'identity_refresh_required') && (
        <Button disabled={busy} onClick={handleRetry}>
          {t('Retry')}
        </Button>
      )}
      {(error === 'sign_in_required' || error === 'verification_required') && (
        <Button disabled={busy} onClick={handleSignIn}>
          {t('Sign in again')}
        </Button>
      )}
      {details && (
        <>
          <Typography>
            {isDynamicPolicy(details)
              ? t('{{client}} wants access to your AI-enabled journeys.', {
                  client: details.clientName
                })
              : t('{{client}} wants access to your selected journeys.', {
                  client: details.clientName
                })}
          </Typography>
          <Typography sx={{ overflowWrap: 'anywhere' }}>
            {t('Client: {{clientId}}', { clientId: details.clientId })}
          </Typography>
          <Typography sx={{ overflowWrap: 'anywhere' }}>
            {t('Return address: {{redirectUri}}', {
              redirectUri: details.redirectUri
            })}
          </Typography>
          {isDynamicPolicy(details) && (
            <Alert severity="info">
              {t(
                'This includes current and future ordinary journeys with Allow AI editing enabled that you can access in Admin, including teams you join later. You can approve with no eligible journeys. Supported edits to published journeys change live content. Existing Admin permissions always apply.'
              )}
            </Alert>
          )}
          {!isDynamicPolicy(details) && (
            <Typography>
              {t(
                'Existing Admin permissions always apply. Editing is limited to ordinary drafts. Publishing, Hosts and creating journeys are excluded.'
              )}
            </Typography>
          )}
          {!review ? (
            <>
              {details.reconnectableConnections?.map((connection) => (
                <Button
                  key={connection.id}
                  disabled={busy}
                  onClick={() => {
                    setReconnect(connection)
                    setMode(connection.mode)
                    setSelected(connection.journeyIds)
                  }}
                >
                  {t('Reconnect connection {{id}}', {
                    id: connection.id
                  })}
                </Button>
              ))}
              {reconnect && (
                <Alert severity="info">
                  {t(
                    'Reconnecting keeps the existing expiry and selected access. It does not renew consent.'
                  )}
                </Alert>
              )}
              <FormControl>
                <FormLabel id="agent-access-mode">{t('Access')}</FormLabel>
                <RadioGroup
                  aria-disabled={Boolean(reconnect)}
                  aria-labelledby="agent-access-mode"
                  value={mode}
                  onChange={(event) => {
                    setMode(event.target.value as 'view' | 'edit')
                    setSelected([])
                  }}
                >
                  <FormControlLabel
                    value="view"
                    control={<Radio />}
                    disabled={busy || Boolean(reconnect)}
                    label={t('View only')}
                  />
                  <FormControlLabel
                    value="edit"
                    control={<Radio />}
                    disabled={
                      busy || Boolean(reconnect) || !details.canRequestEdit
                    }
                    label={
                      isDynamicPolicy(details)
                        ? t('View and edit')
                        : t('View and edit drafts')
                    }
                  />
                </RadioGroup>
              </FormControl>
              {!isDynamicPolicy(details) && (
                <Typography>
                  {mode === 'view'
                    ? t(
                        'Read and preview selected journeys. No changes, uploads, image generation, attachment or undo/redo.'
                      )
                    : t(
                        'Read and preview selected journeys, edit draft content, upload or generate media on request, attach media and undo/redo eligible agent edits.'
                      )}
                </Typography>
              )}
              {!isDynamicPolicy(details) && (
                <FormControl component="fieldset">
                  <FormLabel component="legend">
                    {t('Select journeys')}
                  </FormLabel>
                  <FormGroup>
                    {details.journeys.map((journey) => (
                      <FormControlLabel
                        key={journey.id}
                        control={
                          <Checkbox
                            checked={selected.includes(journey.id)}
                            disabled={
                              busy ||
                              Boolean(reconnect) ||
                              (mode === 'edit' && !journey.canEdit)
                            }
                            onChange={(_event, checked) =>
                              setSelected((current) =>
                                checked
                                  ? [...current, journey.id]
                                  : current.filter((id) => id !== journey.id)
                              )
                            }
                          />
                        }
                        label={journey.title}
                      />
                    ))}
                  </FormGroup>
                </FormControl>
              )}
              {!isDynamicPolicy(details) && details.journeys.length === 0 && (
                <Typography>
                  {t('No eligible journeys are available for this account.')}
                </Typography>
              )}
              <FormControl>
                <FormLabel id="agent-consent-duration">
                  {t('Connection duration')}
                </FormLabel>
                <Select
                  disabled={busy || Boolean(reconnect)}
                  aria-labelledby="agent-consent-duration"
                  value={duration}
                  onChange={(event) => setDuration(event.target.value)}
                >
                  <MenuItem value="day">{t('One day')}</MenuItem>
                  <MenuItem value="week">{t('One week')}</MenuItem>
                  <MenuItem value="month">{t('One month')}</MenuItem>
                  <MenuItem value="year">{t('One year')}</MenuItem>
                </Select>
              </FormControl>
              {reconnect && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setReconnect(undefined)
                    setSelected([])
                  }}
                >
                  {t('Create a separate connection')}
                </Button>
              )}
              <Button
                variant="contained"
                disabled={
                  busy || (!isDynamicPolicy(details) && selected.length === 0)
                }
                onClick={handleReview}
              >
                {t('Review connection')}
              </Button>
              <Button disabled={busy} onClick={() => handleDecision('deny')}>
                {t('Deny connection')}
              </Button>
            </>
          ) : (
            <>
              <Typography>
                {review.mode === 'view'
                  ? t('View only')
                  : isDynamicPolicy(details)
                    ? t('View and edit')
                    : t('View and edit drafts')}
              </Typography>
              {review.journeyIds.map((id) => (
                <Typography key={id}>
                  {details.journeys.find((journey) => journey.id === id)?.title}
                </Typography>
              ))}
              <Typography>
                {t(
                  'Access expires at {{expiry}}. Using or refreshing the connection will not extend this time.',
                  {
                    expiry: formatConnectionExpiry(review.expiresAt, locale, {
                      includeTime: true
                    })
                  }
                )}
              </Typography>
              {!review.reconnect && (
                <Typography>
                  {t(
                    'Review this deadline and approve within one minute. If the review expires, review your selection again.'
                  )}
                </Typography>
              )}
              <Button
                variant="contained"
                disabled={busy}
                onClick={() => handleDecision('approve')}
              >
                {t('Approve connection')}
              </Button>
              <Button disabled={busy} onClick={() => handleDecision('deny')}>
                {t('Deny connection')}
              </Button>
              <Button disabled={busy} onClick={() => setReview(undefined)}>
                {t('Change selection')}
              </Button>
            </>
          )}
        </>
      )}
    </Stack>
  )
}
