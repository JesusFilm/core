import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useRef, useState } from 'react'

import type { AgentConnection } from '../../../libs/agentConnections'

interface ConnectionAccessProps {
  connection: AgentConnection
  csrf: string
  pending: boolean
  send: <T>(path: string, body: unknown) => Promise<T>
  onClose: () => void
  onComplete: () => void
}

export function ConnectionAccess({
  connection,
  csrf,
  pending,
  send,
  onClose,
  onComplete
}: ConnectionAccessProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const requestPending = useRef(false)
  const [requestBusy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const busy = requestBusy || pending

  async function handleDisconnect(): Promise<void> {
    if (busy || requestPending.current) return
    requestPending.current = true
    setBusy(true)
    setError(false)
    try {
      await send(`/${encodeURIComponent(connection.id)}/disconnect`, {
        csrf,
        expectedVersion: connection.version,
        clientId: connection.clientId
      })
      onComplete()
    } catch {
      setError(true)
    } finally {
      requestPending.current = false
      setBusy(false)
    }
  }

  return (
    <Stack spacing={2}>
      <Typography variant="h5">
        {t('Disconnect connection {{id}}', { id: connection.id })}
      </Typography>
      <Typography>
        {t('Client: {{clientId}}', { clientId: connection.clientId })}
      </Typography>
      {error && (
        <Alert severity="error">
          {t(
            'Connection details changed or are unavailable. Refresh and review again before approving.'
          )}
        </Alert>
      )}
      <Alert severity="warning">
        {t(
          'Disconnect stops new work immediately. The change stays Pending until accepted work settles. Reversible history will be discarded. Saved journeys and successful media are kept.'
        )}
      </Alert>
      <Button
        variant="contained"
        color="error"
        disabled={busy}
        onClick={handleDisconnect}
      >
        {t('Confirm disconnect')}
      </Button>
      <Button disabled={busy} onClick={onClose}>
        {t('Cancel')}
      </Button>
    </Stack>
  )
}
