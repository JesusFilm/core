import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

import { EDIT_TOOLBAR_HEIGHT } from './constants'
import { EditorContent, type EditorContentProps } from './EditorContent'

interface EditorProps extends EditorContentProps {
  agentActive?: boolean
}

/**
 * Editor initializes the journey provider and editor provider states which all
 * descendants are able to make use of via useJourney and useEditor
 * respectively.
 */
export function Editor({
  agentActive = false,
  ...props
}: EditorProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  return (
    <>
      {agentActive && (
        <Box
          sx={{
            position: 'fixed',
            top: EDIT_TOOLBAR_HEIGHT + 8,
            left: 16,
            zIndex: (theme) => theme.zIndex.appBar - 1,
            pointerEvents: 'none'
          }}
          role="status"
          aria-live="polite"
        >
          <Chip size="small" label={t('AI agent active')} />
        </Box>
      )}
      <EditorContent {...props} />
    </>
  )
}
