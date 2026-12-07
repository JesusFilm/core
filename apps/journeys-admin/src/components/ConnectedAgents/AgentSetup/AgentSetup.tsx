import Button from '@mui/material/Button'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { type ReactElement } from 'react'

import { useFlags } from '@core/shared/ui/FlagsProvider'

import { useMcpOnboarding } from '../../McpOnboarding/McpOnboarding'

export function AgentSetup(): ReactElement | null {
  const { nextstepsMcp } = useFlags()
  const { publicUrl } = useMcpOnboarding()
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const router = useRouter()
  if (nextstepsMcp !== true) return null

  async function handleCopy(): Promise<void> {
    if (!publicUrl) return
    try {
      await navigator.clipboard.writeText(publicUrl)
      enqueueSnackbar(t('Link copied'), { variant: 'success' })
    } catch {
      enqueueSnackbar(t('Could not copy the link. Try again.'), {
        variant: 'error'
      })
    }
  }

  return (
    <Stack spacing={2} id="setup">
      {router.query.help === 'access' && (
        <Stack spacing={1} id="connection-access">
          <Typography variant="h5">{t('Connection access')}</Typography>
          <Typography>
            {t(
              'Your agent has View only access. Use Change access below to request View and edit access, then reconnect from your client and approve the connection.'
            )}
          </Typography>
        </Stack>
      )}
      <Typography variant="h5">{t('Set up your AI agent')}</Typography>
      {publicUrl && (
        <>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{publicUrl}</Typography>
          <Button onClick={handleCopy}>{t('Copy MCP URL')}</Button>
          <Typography>
            {t(
              'Help me add NextSteps MCP to this client using `{{url}}`. Show me where to add the connector and where to sign in. After I approve the connection, list the journeys I can access.',
              { url: publicUrl }
            )}
          </Typography>
        </>
      )}
      <Typography>
        {t(
          'Add a custom connector in your client, follow its sign-in link, sign in to NextSteps, and review and approve the requested connection. Return to your client to finish connecting.'
        )}
      </Typography>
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
    </Stack>
  )
}
