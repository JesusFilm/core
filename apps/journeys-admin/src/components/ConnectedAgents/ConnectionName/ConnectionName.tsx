import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useState } from 'react'

import type { AgentConnection } from '../../../libs/agentConnections'

export type ConnectionNameChange =
  | { operation: 'rename'; name: string }
  | { operation: 'reset' }

interface ConnectionNameProps {
  connection: AgentConnection
  disabled: boolean
  onSave: (change: ConnectionNameChange) => Promise<boolean>
}

export function ConnectionName({
  connection,
  disabled,
  onSave
}: ConnectionNameProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState(false)
  const label =
    connection.displayName ??
    connection.clientName ??
    t('Agent connection {{id}}', { id: connection.id.slice(0, 8) })
  const name = value.normalize('NFC').trim()
  const valid =
    name.length > 0 && name.length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(name)

  async function handleSave(change: ConnectionNameChange): Promise<void> {
    setError(false)
    if (await onSave(change)) setEditing(false)
    else setError(true)
  }

  return (
    <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
      <Typography variant="h6" component="h3" sx={{ overflowWrap: 'anywhere' }}>
        {label}
      </Typography>
      {error && (
        <Alert severity="error">
          {t(
            'Could not update the connection name. Refresh connections and try again.'
          )}
        </Alert>
      )}
      {editing ? (
        <Stack
          component="form"
          spacing={1}
          onSubmit={(event) => {
            event.preventDefault()
            if (!disabled && valid)
              void handleSave({ operation: 'rename', name })
          }}
        >
          <TextField
            autoFocus
            label={t('Connection name')}
            value={value}
            disabled={disabled}
            onChange={(event) => setValue(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }}
            helperText={t(
              'Use between 1 and 120 characters. This name only changes how the connection appears.'
            )}
          />
          <Stack direction="row" spacing={1}>
            <Button
              type="submit"
              disabled={disabled || !valid}
              aria-label={t('Save name for connection {{id}}', {
                id: connection.id
              })}
            >
              {t('Save name')}
            </Button>
            <Button
              disabled={disabled}
              onClick={() => {
                setEditing(false)
                setError(false)
              }}
            >
              {t('Cancel')}
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
          <Button
            disabled={disabled}
            aria-label={t('Rename connection {{id}}', { id: connection.id })}
            onClick={() => {
              setValue(label)
              setEditing(true)
              setError(false)
            }}
          >
            {t('Rename')}
          </Button>
          {connection.displayName != null && (
            <Button
              disabled={disabled}
              aria-label={t('Reset name for connection {{id}}', {
                id: connection.id
              })}
              onClick={() => {
                void handleSave({ operation: 'reset' })
              }}
            >
              {t('Reset name')}
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  )
}
