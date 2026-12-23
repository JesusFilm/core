import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Link from '@mui/material/Link'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import { styled } from '@mui/material/styles'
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
import { AiButton } from '../../AiButton'
import { useMcpOnboarding } from '../../McpOnboarding/McpOnboarding'

const CopyBox = styled(Paper)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  padding: theme.spacing(2),
  '& > .MuiTypography-root': { overflowWrap: 'anywhere' },
  '& > .MuiButton-root': { alignSelf: 'flex-end' }
}))

const AddAgentButton = styled(AiButton)(({ theme }) => ({
  marginLeft: 'auto',
  flexShrink: 0,
  [theme.breakpoints.down('md')]: {
    minWidth: 44,
    paddingInline: 10,
    '& .MuiButton-startIcon': {
      marginLeft: 0,
      marginRight: 0
    }
  }
}))

const AddAgentLabel = styled(Box)(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'inline' }
}))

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
        'Help me connect NextSteps MCP to the AI client I’m using at {{url}}.\n\nFor a publicly reachable URL, prefer the client’s hosted connector setup. Use the official NextSteps connector if it points to this environment, or add the URL as a custom hosted connector. If hosted setup is unavailable or fails, try the client’s native Streamable HTTP MCP setup. For a localhost or private network URL, start with native setup.\n\nIf you can start the connection, go ahead. Otherwise, show me the exact settings or commands to use. If the client supports choosing scopes, request journeys:read and journeys:edit. I’ll choose View only or View and edit and approve on the Next Steps Connect an agent page.\n\nOnce I approve, list the journeys I can access. If setup fails, tell me which connection path you tried, where it stopped, and the exact error.\n\nIf the list is empty, tell me that no journeys are available to this connection yet. Ask me to check Allow AI editing in the settings for each existing journey I want you to edit in NextSteps and turn it on where needed. Once I confirm, retry listing the journeys I can access.',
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
      setCopyError(
        content === 'url'
          ? t('Could not copy the link. Try again.')
          : t('Could not copy the setup prompt. Try again.')
      )
    }
  }

  return (
    <>
      <AddAgentButton
        ref={trigger}
        aria-label={t('Add an agent')}
        startIcon={<PlusIcon />}
        variant="contained"
        onClick={handleOpen}
      >
        <AddAgentLabel as="span">{t('Add an agent')}</AddAgentLabel>
      </AddAgentButton>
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
            {(copyError || !serverUrl) && (
              <Alert severity="error">
                {copyError ??
                  t('The MCP server URL is unavailable. Try again later.')}
              </Alert>
            )}
            {router.query.help === 'access' && (
              <Stack spacing={1} id="connection-access">
                <Typography variant="h5">{t('Connection access')}</Typography>
                <Typography>
                  {t(
                    'Your agent has {{viewOnly}} access. Close this guide and choose {{edit}} for your connection. Under {{access}}, select {{viewAndEdit}} for connections that can access eligible journeys, or {{viewAndEditDrafts}} for connections limited to selected journeys. Choose {{save}} to review the access changes, then {{save}} again to approve them. Reconnect from your client.',
                    {
                      viewOnly: t('View only'),
                      edit: t('Edit'),
                      access: t('Access'),
                      viewAndEdit: t('View and edit'),
                      viewAndEditDrafts: t('View and edit drafts'),
                      save: t('Save')
                    }
                  )}
                </Typography>
              </Stack>
            )}
            <Stack spacing={1}>
              <Typography component="h3" variant="h5">
                {t('Agent setup')}
              </Typography>
              <Typography>
                {t('Copy the following prompt into your agent of choice.')}
              </Typography>
              <CopyBox variant="outlined">
                {setupPrompt && (
                  <Typography sx={{ whiteSpace: 'pre-line' }}>
                    {setupPrompt}
                  </Typography>
                )}
                <Button
                  onClick={() => handleCopy('prompt')}
                  disabled={!setupPrompt}
                >
                  {t('Copy setup prompt')}
                </Button>
              </CopyBox>
            </Stack>
            <Divider>{t('OR')}</Divider>
            <Stack spacing={1}>
              <Typography component="h3" variant="h5">
                {t('Manual setup')}
              </Typography>
              <Typography>
                {t(
                  'Add a custom MCP connection in your client and paste this address. Sign in to Next Steps when prompted, then choose your access and approve the connection.'
                )}
              </Typography>
              <CopyBox variant="outlined">
                {serverUrl && <Typography>{serverUrl}</Typography>}
                <Button onClick={() => handleCopy('url')} disabled={!serverUrl}>
                  {t('Copy MCP URL')}
                </Button>
              </CopyBox>
            </Stack>
            <Typography>
              {t(
                'Follow the sign-in link and sign in to Next Steps. On Connect an agent, choose View only or View and edit, review the duration, and approve the connection. View and edit is available only when your client requests it. Return to your client and ask it to list the journeys it can see.'
              )}
            </Typography>
            <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
              <Link
                href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('ChatGPT setup guide')}
              </Link>
              <Link
                href="https://learn.chatgpt.com/docs/extend/mcp"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('Codex setup guide')}
              </Link>
              <Link
                href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('Claude setup guide')}
              </Link>
              <Link
                href="https://code.claude.com/docs/en/mcp"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('Claude Code setup guide')}
              </Link>
            </Stack>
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
