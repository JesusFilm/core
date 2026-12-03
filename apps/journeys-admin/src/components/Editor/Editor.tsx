import type { Theme } from '@mui/material/styles'
import Backdrop from '@mui/material/Backdrop'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import useMediaQuery from '@mui/material/useMediaQuery'
import { ReactElement, useEffect, useState } from 'react'
import { HotkeysProvider } from 'react-hotkeys-hook'
import { useTranslation } from 'next-i18next/pages'

import { TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider, EditorState } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { transformer } from '@core/journeys/ui/transformer'

import { BlockFields_StepBlock as StepBlock } from '../../../__generated__/BlockFields'
import { GetJourney_journey as Journey } from '../../../__generated__/GetJourney'
import { User } from '../../libs/auth'
import { MuxVideoUploadProvider } from '../MuxVideoUploadProvider'

import { EditorLayoutProvider } from './EditorLayoutContext'
import { Fab } from './Fab'
import { FontLoader } from './FontLoader/FontLoader'
import { Hotkeys } from './Hotkeys'
import { LayeredView } from './LayeredView'
import { Slider } from './Slider'
import { Toolbar } from './Toolbar'
import { getEditorDocuments } from './utils/getEditorDocuments'

interface EditorProps {
  journey?: Journey
  selectedStepId?: string
  initialState?: Partial<EditorState>
  user?: User | null
  onRefresh?: () => Promise<void>
}

/**
 * Editor initializes the journey provider and editor provider states which all
 * descendants are able to make use of via useJourney and useEditor
 * respectively.
 */
export function Editor({
  journey,
  selectedStepId,
  initialState,
  user,
  onRefresh
}: EditorProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    if (!refreshing) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const editorDocuments = getEditorDocuments()
    editorDocuments.forEach((editorDocument) =>
      editorDocument.addEventListener('keydown', handleKeyDown, true)
    )
    return () =>
      editorDocuments.forEach((editorDocument) =>
        editorDocument.removeEventListener('keydown', handleKeyDown, true)
      )
  }, [refreshing])
  // noSsr defers the match to the client so the editor renders the correct
  // surface on first paint instead of mounting <Slider /> then remounting
  // <LayeredView /> (which would flash and remount React Flow) on desktop
  const mdUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('md'), {
    noSsr: true
  })
  const steps =
    journey != null
      ? (transformer(journey.blocks ?? []) as Array<TreeBlock<StepBlock>>)
      : undefined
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
              <Box inert={refreshing} sx={{ display: 'contents' }}>
                <Hotkeys />
                <Toolbar
                  user={user}
                  onRefresh={onRefresh}
                  onRefreshingChange={setRefreshing}
                />
                {mdUp ? <LayeredView /> : <Slider />}
                <Fab variant="mobile" />
              </Box>
              <Backdrop
                open={refreshing}
                sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
              >
                <CircularProgress aria-label={t('Refreshing journey')} />
              </Backdrop>
            </EditorLayoutProvider>
          </HotkeysProvider>
        </MuxVideoUploadProvider>
      </EditorProvider>
    </JourneyProvider>
  )
}
