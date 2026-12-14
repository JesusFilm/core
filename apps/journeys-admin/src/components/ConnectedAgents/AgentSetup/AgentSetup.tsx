import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { type ReactElement, useEffect, useRef, useState } from 'react'

import { useFlags } from '@core/shared/ui/FlagsProvider'
import PlusIcon from '@core/shared/ui/icons/Plus1'

import { useAuth } from '../../../libs/auth'
import {
  clearBannerSetupIntent,
  readBannerSetupIntent
} from '../../../libs/bannerSetupIntent'
import { mcpPublicUrl } from '../../../libs/mcpPublicUrl'
import { useMcpOnboarding } from '../../McpOnboarding/McpOnboarding'

export function AgentSetup(): ReactElement | null {
  const { user } = useAuth()
  const { nextstepsMcp } = useFlags()
  const { publicUrl } = useMcpOnboarding()
  const serverUrl = mcpPublicUrl({ MCP_PUBLIC_URL: publicUrl ?? undefined })
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [copyError, setCopyError] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (nextstepsMcp !== true || !router.asPath?.includes('#setup')) return
    trigger.current?.focus()
    setOpen(true)
  }, [nextstepsMcp, router.asPath])
  if (nextstepsMcp !== true) return null

  const setupPrompt = serverUrl
    ? t(
        "Help me connect NextSteps MCP to this client at {{url}}. Start the connection if you can, or show me where to add it. If this client supports scope options, request journeys:read and journeys:edit so both access choices are available. I'll choose View only or View and edit and approve the connection on the Next Steps Connect an agent page. Do not ask me to choose access in chat. Once I approve, list the journeys I can access.",
        { url: serverUrl }
      )
    : null

  function handleClose(): void {
    setOpen(false)
    setCopyError(undefined)
    if (router.asPath?.includes('#setup'))
      void router.replace('/agents', undefined, { shallow: true })
  }

  function handleOpen(): void {
    const intent = user ? readBannerSetupIntent(user.id) : null
    if (intent) clearBannerSetupIntent(intent.accountId, intent.attemptId)
    setOpen(true)
  }

  async function handleCopy(content: 'url' | 'prompt'): Promise<void> {
    setCopyError(undefined)
    if (!serverUrl || !setupPrompt) {
      setCopyError(t('The MCP server URL is unavailable. Try again later.'))
      return
    }
    try {
      await navigator.clipboard.writeText(
        content === 'url' ? serverUrl : setupPrompt
      )
      enqueueSnackbar(
        content === 'url' ? t('Link copied') : t('Prompt copied'),
        { variant: 'success' }
      )
    } catch {
      setCopyError(t('Could not copy the link. Try again.'))
    }
  }

  return (
    <>
      <Button
        ref={trigger}
        startIcon={<PlusIcon />}
        variant="contained"
        onClick={handleOpen}
        sx={{ ml: 'auto', flexShrink: 0 }}
      >
        {t('Add an agent')}
      </Button>
      <Dialog
        open={open}
        onClose={handleClose}
        aria-labelledby="agent-setup-title"
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="agent-setup-title">
          {t('Set up your AI agent')}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            {copyError && <Alert severity="error">{copyError}</Alert>}
            {router.query.help === 'access' && (
              <Stack spacing={1} id="connection-access">
                <Typography variant="h5">{t('Connection access')}</Typography>
                <Typography>
                  {t(
                    'Your agent has View only access. Close this guide and use Change access to request View and edit access, then reconnect from your client and approve the connection.'
                  )}
                </Typography>
              </Stack>
            )}
            <Typography>
              {t(
                "Choose your agent's custom MCP connection option. Copy the full MCP server URL below and paste it into your client."
              )}
            </Typography>
            {serverUrl && (
              <Typography sx={{ overflowWrap: 'anywhere' }}>
                {serverUrl}
              </Typography>
            )}
            <Button onClick={() => handleCopy('url')}>
              {t('Copy MCP URL')}
            </Button>
            <Typography>
              {t(
                'Follow the sign-in link and sign in to Next Steps. On Connect an agent, choose View only or View and edit, review the duration, and approve the connection. View and edit is available only when your client requests it. Return to your client and ask it to list the journeys it can see.'
              )}
            </Typography>
            {setupPrompt && <Typography>{setupPrompt}</Typography>}
            <Button onClick={() => handleCopy('prompt')}>
              {t('Copy setup prompt')}
            </Button>
            <Link
              href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('ChatGPT setup guide')}
            </Link>
            <Link
              href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Claude setup guide')}
            </Link>
            <Typography>
              {t(
                'After your client finishes connecting and lists your journeys, return to your original Connected agents tab. Use Refresh connections if needed. Some clients keep their own completion page.'
              )}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose}>{t('Done')}</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
