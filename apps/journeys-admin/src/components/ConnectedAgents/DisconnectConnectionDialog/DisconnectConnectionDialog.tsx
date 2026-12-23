import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useRef, useState } from 'react'

import type { AgentConnection } from '../../../libs/agentConnections'

interface DisconnectConnectionDialogProps {
  connection: AgentConnection
  defaultLabel: string
  csrf: string
  pending: boolean
  send: <T>(path: string, body: unknown) => Promise<T>
  onClose: () => void
  onComplete: () => void
}

export function DisconnectConnectionDialog({
  connection,
  defaultLabel,
  csrf,
  pending,
  send,
  onClose,
  onComplete
}: DisconnectConnectionDialogProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const requestPending = useRef(false)
  const [requestBusy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const busy = requestBusy || pending

  function handleClose(): void {
    if (!busy && !requestPending.current) onClose()
  }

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
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="disconnect-connection-title"
      aria-describedby="disconnect-connection-warning"
      onClose={handleClose}
    >
      <DialogTitle id="disconnect-connection-title">
        {t('Disconnect connection {{id}}', {
          id: connection.displayName ?? defaultLabel
        })}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={3}>
          <Typography>
            {t('Client: {{clientId}}', { clientId: connection.clientId })}
          </Typography>
          <Typography>
            {t('Connection: {{id}}', { id: connection.id })}
          </Typography>
          {error && (
            <Alert severity="error">
              {t(
                'Connection details changed or are unavailable. Refresh and review again before approving.'
              )}
            </Alert>
          )}
          <Alert severity="warning" id="disconnect-connection-warning">
            {t(
              'Disconnect stops new work immediately. The change stays Pending until accepted work settles. Reversible history will be discarded. Saved journeys and successful media are kept.'
            )}
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={handleClose}>
          {t('Cancel')}
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={busy}
          onClick={handleDisconnect}
        >
          {t('Confirm disconnect')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
