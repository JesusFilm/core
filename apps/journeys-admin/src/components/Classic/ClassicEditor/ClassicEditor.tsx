import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import { ReactElement } from 'react'
import { HotkeysProvider } from 'react-hotkeys-hook'

import { TreeBlock } from '@core/journeys/ui/block'
import { ActiveSlide, EditorProvider } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { transformer } from '@core/journeys/ui/transformer'

import { BlockFields_StepBlock as StepBlock } from '../../../../__generated__/BlockFields'
import { GetJourney_journey as Journey } from '../../../../__generated__/GetJourney'
import { User } from '../../../libs/auth'
import { BlockDeleteProvider } from '../../Editor/BlockDeleteProvider'
import { EditorLayoutProvider } from '../../Editor/EditorLayoutContext'
import { FontLoader } from '../../Editor/FontLoader/FontLoader'
import { Hotkeys } from '../../Editor/Hotkeys'
import { MuxVideoUploadProvider } from '../../MuxVideoUploadProvider'
import { ClassicBottomToolbar } from '../ClassicBottomToolbar'
import { ClassicCardArea } from '../ClassicCardArea'
import { ClassicCardViewGuard } from '../ClassicCardViewGuard'
import { ClassicKeyboardProvider } from '../ClassicKeyboardProvider'
import { ClassicPinnedTopBar } from '../ClassicPinnedTopBar'
import { ClassicSelectionProvider } from '../ClassicSelectionProvider'
import { ClassicStatusBar } from '../ClassicStatusBar'
import { ClassicToolbar } from '../ClassicToolbar'

interface ClassicEditorProps {
  journey?: Journey
  selectedStepId?: string
  user?: User | null
}

/**
 * The classic (mobile only) editor shell. It sets up the same journey and
 * editor providers as Editor, so every descendant can keep using useJourney
 * and useEditor, but lays the screen out card first: the top toolbar, one
 * card, and the space reserved for the two bottom toolbar rows.
 */
export function ClassicEditor({
  journey,
  selectedStepId,
  user
}: ClassicEditorProps): ReactElement {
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
          // the card is the main screen: there is no map slide to start on
          activeSlide: ActiveSlide.Content
        }}
      >
        <MuxVideoUploadProvider>
          <HotkeysProvider>
            <EditorLayoutProvider value="slider">
              <BlockDeleteProvider>
                <FontLoader
                  fonts={[
                    journey?.journeyTheme?.headerFont ?? '',
                    journey?.journeyTheme?.bodyFont ?? '',
                    journey?.journeyTheme?.labelFont ?? ''
                  ]}
                />
                <Hotkeys />
                <ClassicStatusBar />
                <ClassicCardViewGuard>
                  <ClassicSelectionProvider>
                    <ClassicKeyboardProvider>
                      <Stack
                        data-testid="ClassicEditor"
                        sx={{
                          height: '100svh',
                          overflow: 'hidden',
                          backgroundColor: 'background.default'
                        }}
                      >
                        <ClassicPinnedTopBar>
                          <ClassicToolbar user={user} />
                        </ClassicPinnedTopBar>
                        <Box sx={{ flexGrow: 1, minHeight: 0 }}>
                          <ClassicCardArea />
                        </Box>
                        <Box
                          data-testid="ClassicBottomToolbarSpace"
                          sx={{ flexShrink: 0 }}
                        >
                          <ClassicBottomToolbar />
                        </Box>
                      </Stack>
                    </ClassicKeyboardProvider>
                  </ClassicSelectionProvider>
                </ClassicCardViewGuard>
              </BlockDeleteProvider>
            </EditorLayoutProvider>
          </HotkeysProvider>
        </MuxVideoUploadProvider>
      </EditorProvider>
    </JourneyProvider>
  )
}
