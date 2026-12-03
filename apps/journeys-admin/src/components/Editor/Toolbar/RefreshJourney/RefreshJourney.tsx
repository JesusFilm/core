import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
import Snackbar from '@mui/material/Snackbar'
import Tooltip from '@mui/material/Tooltip'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, useRef, useState } from 'react'

import { useCommand } from '@core/journeys/ui/CommandProvider'
import RefreshIcon from '@core/shared/ui/icons/ArrowRefresh6'

import { getMutationActivity } from '../../../../libs/apolloClient'
import { getEditorDocuments } from '../../utils/getEditorDocuments'

interface RefreshJourneyProps {
  onRefresh: () => Promise<void>
  onRefreshingChange: (refreshing: boolean) => void
}

export function RefreshJourney({
  onRefresh,
  onRefreshingChange
}: RefreshJourneyProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const { dispatch } = useCommand()
  const [refreshing, setRefreshing] = useState(false)
  const [failed, setFailed] = useState(false)
  const inFlight = useRef(false)

  async function handleRefresh(): Promise<void> {
    if (inFlight.current) return
    if (
      getMutationActivity().pending > 0 ||
      getEditorDocuments().some(
        (editorDocument) =>
          editorDocument.activeElement?.matches(
            'input, textarea, select, [contenteditable="true"]'
          ) === true ||
          editorDocument.querySelector(
            '[role="dialog"], [data-editor-dirty="true"], [aria-invalid="true"]'
          ) != null
      )
    ) {
      enqueueSnackbar(
        t(
          'Finish editing and wait for your changes to save before refreshing.'
        ),
        { variant: 'info' }
      )
      return
    }

    inFlight.current = true
    setRefreshing(true)
    setFailed(false)
    onRefreshingChange(true)
    try {
      await onRefresh()
      dispatch({ type: 'ClearCommandsAction' })
    } catch {
      setFailed(true)
    } finally {
      inFlight.current = false
      setRefreshing(false)
      onRefreshingChange(false)
    }
  }

  return (
    <>
      <Tooltip title={t('Refresh journey')}>
        <IconButton
          aria-label={t('Refresh journey')}
          disabled={refreshing}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            void handleRefresh()
          }}
        >
          {refreshing ? (
            <CircularProgress size={24} aria-label={t('Refreshing journey')} />
          ) : (
            <RefreshIcon />
          )}
        </IconButton>
      </Tooltip>
      <Snackbar open={failed} onClose={() => setFailed(false)}>
        <Alert
          severity="error"
          onClose={() => setFailed(false)}
          action={
            <Button
              color="inherit"
              onClick={() => {
                void handleRefresh()
              }}
            >
              {t('Retry')}
            </Button>
          }
        >
          {t(
            'Could not refresh journey. Your current view has been kept. Try again after your changes have saved.'
          )}
        </Alert>
      </Snackbar>
    </>
  )
}
