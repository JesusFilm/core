import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import type { Theme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, memo, useMemo } from 'react'
import { HotkeysProvider } from 'react-hotkeys-hook'

import { TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, EditorState } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { transformer } from '@core/journeys/ui/transformer'

import { BlockFields_StepBlock as StepBlock } from '../../../__generated__/BlockFields'
import { GetJourney_journey as Journey } from '../../../__generated__/GetJourney'
import { User } from '../../libs/auth'
import type { JourneyUpdateNotice } from '../../libs/useAdminJourneyQuery/useAdminJourneyQuery'
import { MuxVideoUploadProvider } from '../MuxVideoUploadProvider'

import { EditorLayoutProvider } from './EditorLayoutContext'
import { Fab } from './Fab'
import { FontLoader } from './FontLoader/FontLoader'
import { Hotkeys } from './Hotkeys'
import {
  AppliedJourneyUpdate,
  JourneyUpdateContext
} from './JourneyUpdateContext'
import { LayeredView } from './LayeredView'
import { Slider } from './Slider'
import { Toolbar } from './Toolbar'
import { EDIT_TOOLBAR_HEIGHT } from './constants'

interface EditorProps {
  journey?: Journey
  selectedStepId?: string
  initialState?: Partial<EditorState>
  user?: User | null
  appliedUpdate?: JourneyUpdateNotice
  refreshFailed?: boolean
  agentActive?: boolean
  onRetry?: () => void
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

// Presence changes must not rerender inline editors whose refs focus inputs.
const EditorContent = memo(function EditorContent({
  journey,
  selectedStepId,
  initialState,
  user,
  appliedUpdate,
  refreshFailed = false,
  onRetry
}: Omit<EditorProps, 'agentActive'>): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  // noSsr defers the match to the client so the editor renders the correct
  // surface on first paint instead of mounting <Slider /> then remounting
  // <LayeredView /> (which would flash and remount React Flow) on desktop
  const mdUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('md'), {
    noSsr: true
  })
  const steps = useMemo(
    () =>
      journey != null
        ? (transformer(journey.blocks ?? []) as Array<TreeBlock<StepBlock>>)
        : undefined,
    [journey]
  )
  const selectedStep =
    selectedStepId != null && steps != null
      ? steps.find(({ id }) => id === selectedStepId)
      : undefined

  return (
    <JourneyProvider value={{ journey, renderMode: 'admin' }}>
      <EditorProvider
        initialState={{
          steps,
          selectedStep,
          ...initialState
        }}
      >
        <MuxVideoUploadProvider>
          <HotkeysProvider>
            <EditorLayoutProvider value={mdUp ? 'layered' : 'slider'}>
              <FontLoader
                fonts={[
                  journey?.journeyTheme?.headerFont ?? '',
                  journey?.journeyTheme?.bodyFont ?? '',
                  journey?.journeyTheme?.labelFont ?? ''
                ]}
              />
              <JourneyUpdateContext.Provider value={appliedUpdate}>
                <AppliedJourneyUpdate key={journey?.id} />
                <Box sx={{ display: 'contents' }}>
                  <Hotkeys />
                  <Toolbar user={user} />
                  {refreshFailed && (
                    <Alert
                      severity="warning"
                      action={
                        <Button color="inherit" onClick={onRetry}>
                          {t('Try again')}
                        </Button>
                      }
                    >
                      {t(
                        'This journey changed. Could not load the latest changes. Your current view has been kept.'
                      )}
                    </Alert>
                  )}
                  {mdUp ? <LayeredView /> : <Slider />}
                  <Fab variant="mobile" />
                </Box>
              </JourneyUpdateContext.Provider>
            </EditorLayoutProvider>
          </HotkeysProvider>
        </MuxVideoUploadProvider>
      </EditorProvider>
    </JourneyProvider>
  )
})
