import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useEffect, useRef, useState } from 'react'

import { isDynamicPolicy } from '@core/yoga/mcp/accessPolicy'

import type { AgentConnection } from '../../../libs/agentConnections'
import { formatConnectionExpiry } from '../formatConnectionExpiry'

export interface AccessChange {
  mode: AgentConnection['mode']
  journeyIds: string[]
}

export interface ConnectionChanges {
  displayName?: string | null
  access?: AccessChange
  duration?: string
}

export interface AccessReview {
  reviewToken: string
  version: number
  mode: AgentConnection['mode']
  journeys: AgentConnection['journeys']
}

export interface EditReview {
  access?: AccessReview
  renewalDeferred?: boolean
  renewal?: {
    reviewToken: string
    version: number
    previewExpiresAt: string
    previousExpiresAt: string
  }
}

export interface SaveResult {
  nameSaved?: boolean
  renewed?: boolean
  accessSaved?: boolean
  failed?: boolean
}

interface ConnectionEditProps {
  connection: AgentConnection
  defaultLabel: string
  busy: boolean
  send: <T>(path: string, body: unknown) => Promise<T>
  csrf: string
  onReview: (changes: ConnectionChanges) => Promise<EditReview>
  onSave: (
    changes: ConnectionChanges,
    review: EditReview
  ) => Promise<SaveResult>
  onClose: () => void
}

export function ConnectionEdit({
  connection,
  defaultLabel,
  busy,
  send,
  csrf,
  onReview,
  onSave,
  onClose
}: ConnectionEditProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { locale } = useRouter()
  const dynamic = isDynamicPolicy(connection)
  const label = connection.displayName ?? defaultLabel
  const [name, setName] = useState(label)
  const [mode, setMode] = useState(connection.mode)
  const [journeyIds, setJourneyIds] = useState(
    connection.journeys.map(({ id }) => id)
  )
  const [options, setOptions] = useState(connection.journeys)
  const [loadingOptions, setLoadingOptions] = useState(!dynamic)
  const [optionsUnavailable, setOptionsUnavailable] = useState(false)
  const [duration, setDuration] = useState('')
  const [review, setReview] = useState<EditReview>()
  const [error, setError] = useState<'save' | 'partial' | 'refresh'>()
  const [submission, setSubmission] = useState<'review' | 'save'>()
  const requestPending = useRef<typeof submission>(undefined)

  useEffect(() => {
    if (dynamic) return
    let active = true
    setLoadingOptions(true)
    setOptionsUnavailable(false)
    void send<{ journeys: AgentConnection['journeys'] }>(
      `/${encodeURIComponent(connection.id)}/access-options`,
      {
        csrf,
        expectedVersion: connection.version,
        clientId: connection.clientId
      }
    )
      .then(({ journeys }) => {
        if (active) {
          const available = new Map(
            connection.journeys.map((item) => [item.id, item])
          )
          for (const item of journeys) available.set(item.id, item)
          setOptions([...available.values()])
        }
      })
      .catch(() => {
        if (active) setOptionsUnavailable(true)
      })
      .finally(() => {
        if (active) setLoadingOptions(false)
      })
    return () => {
      active = false
    }
  }, [connection, csrf, dynamic, send])

  const normalizedName = name.normalize('NFC').trim()
  const displayName =
    normalizedName && normalizedName !== defaultLabel.normalize('NFC').trim()
      ? normalizedName
      : null
  const existingJourneyIds = new Set(connection.journeys.map(({ id }) => id))
  const addsJourney = journeyIds.some((id) => !existingJourneyIds.has(id))
  const changesToEdit = mode === 'edit' && connection.mode === 'view'
  const changedJourneys =
    !dynamic && (journeyIds.length !== existingJourneyIds.size || addsJourney)
  const changes: ConnectionChanges = {
    displayName:
      normalizedName === label.normalize('NFC').trim() ||
      displayName === (connection.displayName ?? null)
        ? undefined
        : displayName,
    access:
      mode !== connection.mode || changedJourneys
        ? { mode, journeyIds: dynamic ? [] : journeyIds }
        : undefined,
    duration: duration || undefined
  }
  const saving = busy || submission != null
  const invalidAccess =
    changes.access != null &&
    !dynamic &&
    (loadingOptions ||
      journeyIds.length === 0 ||
      (optionsUnavailable && (addsJourney || changesToEdit)))
  const invalidName =
    changes.displayName != null &&
    (normalizedName.length > 120 || /[\p{Cc}\p{Cf}]/u.test(normalizedName))
  const noChanges =
    changes.displayName === undefined && !changes.access && !changes.duration

  function handleClose(): void {
    if (requestPending.current !== 'save') onClose()
  }

  async function handleSubmit(): Promise<void> {
    if (
      saving ||
      requestPending.current ||
      noChanges ||
      invalidName ||
      invalidAccess
    )
      return
    const action =
      !review && (changes.access || changes.duration) ? 'review' : 'save'
    requestPending.current = action
    setSubmission(action)
    setError(undefined)
    try {
      if (action === 'review') {
        setReview(await onReview(changes))
        return
      }
      const result = await onSave(changes, review ?? {})
      if (result.renewed) setDuration('')
      if (result.failed) {
        setReview(undefined)
        const someSaved =
          result.nameSaved || result.renewed || result.accessSaved
        const someUnsaved =
          (changes.displayName !== undefined && !result.nameSaved) ||
          (changes.duration !== undefined && !result.renewed) ||
          (changes.access !== undefined && !result.accessSaved)
        setError(someSaved ? (someUnsaved ? 'partial' : 'refresh') : 'save')
      }
    } catch {
      setReview(undefined)
      setError('save')
    } finally {
      requestPending.current = undefined
      setSubmission(undefined)
    }
  }

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="edit-connection-title"
      onClose={handleClose}
    >
      <DialogTitle id="edit-connection-title">
        {t('Edit connection {{id}}', { id: label })}
      </DialogTitle>
      <Stack
        component="form"
        sx={{ minHeight: 0, overflow: 'hidden' }}
        onSubmit={(event) => {
          event.preventDefault()
          void handleSubmit()
        }}
      >
        <DialogContent dividers>
          <Stack spacing={3}>
            {error && (
              <Alert severity="error">
                {error === 'partial'
                  ? t(
                      'Some changes were saved. Review the remaining changes and try again.'
                    )
                  : error === 'refresh'
                    ? t(
                        'Changes were saved, but the connection details could not be refreshed. Refresh connections before editing again.'
                      )
                    : t(
                        'Could not save connection changes. Review your entries and try again.'
                      )}
              </Alert>
            )}
            <TextField
              label={t('Connection name')}
              value={name}
              placeholder={defaultLabel}
              disabled={saving}
              onChange={(event) => {
                setName(event.target.value)
                setReview(undefined)
              }}
              slotProps={{ htmlInput: { maxLength: 120 } }}
              helperText={t('Leave blank to use the default name.')}
            />
            <TextField
              select
              label={t('Access')}
              value={mode}
              disabled={saving || loadingOptions}
              onChange={(event) => {
                setMode(event.target.value === 'edit' ? 'edit' : 'view')
                setReview(undefined)
              }}
            >
              <MenuItem value="view">{t('View only')}</MenuItem>
              <MenuItem
                value="edit"
                disabled={optionsUnavailable && connection.mode === 'view'}
              >
                {dynamic ? t('View and edit') : t('View and edit drafts')}
              </MenuItem>
            </TextField>
            {!dynamic && (
              <Stack>
                <Typography variant="subtitle2">{t('Journeys')}</Typography>
                {options.map(({ id, title }) => (
                  <FormControlLabel
                    key={id}
                    label={
                      title ??
                      t('Journey {{id}} is not currently accessible.', { id })
                    }
                    control={
                      <Checkbox
                        checked={journeyIds.includes(id)}
                        disabled={
                          saving ||
                          loadingOptions ||
                          (optionsUnavailable &&
                            !existingJourneyIds.has(id) &&
                            !journeyIds.includes(id))
                        }
                        onChange={(_event, checked) => {
                          setJourneyIds((current) =>
                            checked
                              ? [...current, id]
                              : current.filter((item) => item !== id)
                          )
                          setReview(undefined)
                        }}
                      />
                    }
                  />
                ))}
                {optionsUnavailable && (
                  <Typography color="text.secondary">
                    {t(
                      'Journey options are unavailable. You can still reduce existing access.'
                    )}
                  </Typography>
                )}
              </Stack>
            )}
            <TextField
              select
              label={t('Renew for')}
              value={duration}
              disabled={saving}
              onChange={(event) => {
                setDuration(event.target.value)
                setReview(undefined)
              }}
            >
              <MenuItem value="">{t('Keep current expiry')}</MenuItem>
              <MenuItem value="day">{t('One day')}</MenuItem>
              <MenuItem value="week">{t('One week')}</MenuItem>
              <MenuItem value="month">{t('One month')}</MenuItem>
              <MenuItem value="year">{t('One year')}</MenuItem>
            </TextField>
            {review && (
              <Alert severity="warning">
                <Stack spacing={1}>
                  <Typography>
                    {t(
                      'Review the access changes and save to approve them. Your agent will need to reconnect.'
                    )}
                  </Typography>
                  {review.access && (
                    <Typography>
                      {[
                        review.access.mode === 'view'
                          ? t('View only')
                          : dynamic
                            ? t('View and edit')
                            : t('View and edit drafts'),
                        ...review.access.journeys.map(
                          ({ title, id }) => title ?? id
                        )
                      ].join(' · ')}
                    </Typography>
                  )}
                  {review.renewalDeferred && (
                    <Typography>
                      {t(
                        'Save the access changes first. Once the change is complete, reopen Edit to renew.'
                      )}
                    </Typography>
                  )}
                  {review.renewal && (
                    <Typography>
                      {t(
                        'If approved now, access expires at {{expiry}}. The chosen duration starts when the server accepts your approval.',
                        {
                          expiry: formatConnectionExpiry(
                            review.renewal.previewExpiresAt,
                            locale,
                            { includeTime: true }
                          )
                        }
                      )}
                      {review.renewal.previewExpiresAt <
                        review.renewal.previousExpiresAt &&
                        ' ' +
                          t(
                            'This duration shortens the current connection lifetime.'
                          )}
                    </Typography>
                  )}
                </Stack>
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose} disabled={submission === 'save'}>
            {t('Cancel')}
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || noChanges || invalidName || invalidAccess}
          >
            {t('Save')}
          </Button>
        </DialogActions>
      </Stack>
    </Dialog>
  )
}
