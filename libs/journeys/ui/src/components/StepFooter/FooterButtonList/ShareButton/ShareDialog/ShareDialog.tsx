import IconButton, { IconButtonProps } from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import { styled } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement } from 'react'

import { Dialog } from '@core/shared/ui/Dialog'
import FacebookLogo from '@core/shared/ui/icons/FacebookLogo'
import LinkAngled from '@core/shared/ui/icons/LinkAngled'
import TwitterLogo from '@core/shared/ui/icons/TwitterLogo'

const StyledIconButton = styled(IconButton)<
  IconButtonProps & { href?: string; target?: string; rel?: string }
>(({ theme }) => ({
  width: '40px',
  height: '40px',
  backgroundColor: `${theme.palette.grey[700]}FF`,
  '&:hover': {
    backgroundColor: `${theme.palette.grey[700]}BF`
  },
  m: 2
}))

interface ShareDialogProps {
  url?: string
  open: boolean
  closeDialog: () => void
}

export function ShareDialog({
  url,
  open,
  closeDialog
}: ShareDialogProps): ReactElement {
  const { enqueueSnackbar } = useSnackbar()
  const { t } = useTranslation('libs-journeys-ui')

  async function handleCopyLink(): Promise<void> {
    if (url == null) return
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // e.g. NotAllowedError in a cross-origin iframe without allow="clipboard-write"
      enqueueSnackbar(t('Could not copy the link'), {
        variant: 'error',
        preventDuplicate: true
      })
      return
    }
    enqueueSnackbar(t('Copied to clipboard'), {
      variant: 'success',
      preventDuplicate: true
    })
  }

  let element: HTMLElement | undefined
  if (typeof window !== 'undefined') {
    element =
      document.getElementById('embed-fullscreen-container') ?? document.body
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      dialogTitle={{
        title: t('Share'),
        closeButton: true
      }}
      container={element}
      testId="ShareDialog"
    >
      <Stack
        direction="row"
        sx={{
          justifyContent: 'space-around'
        }}
      >
        <Stack
          direction="column"
          spacing={2}
          sx={{
            alignItems: 'center',
            minWidth: '55px'
          }}
        >
          <StyledIconButton onClick={handleCopyLink} size="large">
            <LinkAngled sx={{ color: 'white' }} />
          </StyledIconButton>
          <Typography variant="caption">{t('Copy Link')}</Typography>
        </Stack>

        <Stack
          direction="column"
          spacing={2}
          sx={{
            alignItems: 'center',
            minWidth: '55px'
          }}
        >
          <StyledIconButton
            href={`https://www.facebook.com/sharer/sharer.php?u=${url ?? ''}`}
            target="_blank"
            rel="noopener"
            size="large"
          >
            <FacebookLogo sx={{ fontSize: '48px' }} />
          </StyledIconButton>
          <Typography variant="caption">{t('Facebook')}</Typography>
        </Stack>

        <Stack
          direction="column"
          spacing={2}
          sx={{
            alignItems: 'center',
            minWidth: '55px'
          }}
        >
          <StyledIconButton
            href={`https://twitter.com/intent/tweet?url=${url ?? ''}`}
            target="_blank"
            rel="noopener"
            size="large"
          >
            <TwitterLogo sx={{ fontSize: '48px' }} />
          </StyledIconButton>
          <Typography variant="caption">{t('Twitter')}</Typography>
        </Stack>
      </Stack>
    </Dialog>
  )
}
