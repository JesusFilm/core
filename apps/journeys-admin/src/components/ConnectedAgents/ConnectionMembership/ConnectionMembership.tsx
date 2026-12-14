import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useState } from 'react'

interface MembershipPage {
  journeys: Array<{ id: string; title: string }>
  nextCursor: string | null
}
interface ConnectionMembershipProps {
  connection: { id: string; clientId: string; version: number }
  disabled?: boolean
  csrf: string
  send: <T>(path: string, body: unknown) => Promise<T>
}

export function ConnectionMembership({
  connection,
  disabled = false,
  csrf,
  send
}: ConnectionMembershipProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const [page, setPage] = useState<MembershipPage>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function handleLoad(cursor?: string): Promise<void> {
    setBusy(true)
    setError(false)
    // Replace pages rather than retain titles from a previous rights snapshot.
    setPage(undefined)
    try {
      setPage(
        await send<MembershipPage>(
          `/${encodeURIComponent(connection.id)}/members`,
          {
            csrf,
            clientId: connection.clientId,
            expectedVersion: connection.version,
            ...(cursor ? { cursor } : {})
          }
        )
      )
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack spacing={1}>
      <Button
        disabled={busy || disabled}
        onClick={() => handleLoad()}
        aria-label={t('View current eligible journeys for connection {{id}}', {
          id: connection.id
        })}
      >
        {t('View eligible journeys')}
      </Button>
      {error && (
        <Alert severity="warning">
          {t(
            'Membership changed or is unavailable. Retry from the first page.'
          )}
        </Alert>
      )}
      {page?.journeys.length === 0 && (
        <Typography>
          {t('No eligible journeys are available for this account.')}
        </Typography>
      )}
      {page?.journeys.map((journey) => (
        <Typography key={journey.id}>{journey.title}</Typography>
      ))}
      {page?.nextCursor && (
        <Button
          disabled={busy || disabled}
          onClick={() => handleLoad(page.nextCursor!)}
        >
          {t('Next eligible journeys')}
        </Button>
      )}
    </Stack>
  )
}
