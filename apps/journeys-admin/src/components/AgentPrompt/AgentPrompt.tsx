import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import {
  type ReactElement,
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'

import { useAuth } from '../../libs/auth'
import { getFirebaseAuth } from '../../libs/auth/firebase'

const AgentPromptContext = createContext<
  (accountId: string, prompt: string) => Promise<void>
>(async () => undefined)

export function AgentPromptProvider({
  children
}: {
  children: ReactNode
}): ReactElement {
  const { user } = useAuth()
  const account = useRef(user?.id)
  account.current = user?.id
  const { t } = useTranslation('apps-journeys-admin')
  const { enqueueSnackbar } = useSnackbar()
  const [prepared, setPrepared] = useState<{
    accountId: string
    prompt: string
  }>()
  const [copying, setCopying] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setPrepared(undefined)
  }, [user?.id])

  async function handleCopy(accountId: string, prompt: string): Promise<void> {
    const isCurrent = (): boolean =>
      account.current === accountId &&
      getFirebaseAuth().currentUser?.uid === accountId
    if (!isCurrent()) return
    setCopying(true)
    setFailed(false)
    try {
      await navigator.clipboard.writeText(prompt)
      if (!isCurrent()) return
      setPrepared(undefined)
      enqueueSnackbar(
        t('Prompt copied. Paste it into your AI agent to try it out.'),
        { variant: 'success' }
      )
    } catch {
      if (!isCurrent()) return
      setPrepared({ accountId, prompt })
      setFailed(true)
    } finally {
      setCopying(false)
    }
  }

  return (
    <AgentPromptContext.Provider value={handleCopy}>
      {children}
      <Dialog
        open={Boolean(prepared && prepared.accountId === user?.id)}
        onClose={() => setPrepared(undefined)}
        aria-labelledby="agent-prompt-title"
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="agent-prompt-title">
          {t('Try your AI agent')}
        </DialogTitle>
        <DialogContent>
          {failed && (
            <Alert severity="info">
              {t('Automatic copy was unavailable. Copy the prompt below.')}
            </Alert>
          )}
          <Typography
            sx={{
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              userSelect: 'text',
              mt: 2
            }}
          >
            {prepared?.accountId === user?.id ? prepared?.prompt : ''}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={copying}
            onClick={() =>
              prepared && handleCopy(prepared.accountId, prepared.prompt)
            }
          >
            {t('Copy prompt')}
          </Button>
          <Button onClick={() => setPrepared(undefined)}>{t('Close')}</Button>
        </DialogActions>
      </Dialog>
    </AgentPromptContext.Provider>
  )
}
export const useAgentPrompt = () => useContext(AgentPromptContext)
