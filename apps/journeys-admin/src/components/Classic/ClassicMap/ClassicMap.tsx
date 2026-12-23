import Box from '@mui/material/Box'
import dynamic from 'next/dynamic'
import { type MouseEvent, type ReactElement, useEffect, useState } from 'react'

import {
  ActiveContent,
  ActiveSlide,
  useEditor
} from '@core/journeys/ui/EditorProvider'

import { useClassicToolbarHeight } from '../libs/useClassicToolbarHeight'

const JourneyFlow = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Classic/JourneyFlow" */ '../../Editor/Slider/JourneyFlow'
    ).then((mod) => mod.JourneyFlow),
  { ssr: false }
)

// taps on these parts of a step node keep their own behaviour
const STEP_NODE_MENU_SELECTOR = '#StepBlockNodeMenuIcon, #edit-step'

/**
 * The journey map as a full-screen page under the top toolbar. It is open
 * while the editor's active slide is the journey flow, so anything in the
 * shared editor that focuses the map or the card opens or closes it.
 *
 * Tapping a step selects it, which shows its next-step rows and connectors.
 * Tapping the selected step opens its card. There is no back button: the
 * card the map was opened from is the selected step, so one tap returns to it.
 */
export function ClassicMap(): ReactElement {
  const {
    state: { activeSlide, activeContent, selectedStep, showAnalytics },
    dispatch
  } = useEditor()
  const { height: toolbarHeight } = useClassicToolbarHeight()
  const open = activeSlide === ActiveSlide.JourneyFlow
  // the map is heavy: load it on first open, then keep it so it reopens where
  // it was left
  const [loaded, setLoaded] = useState(open)

  useEffect(() => {
    if (open) setLoaded(true)
  }, [open])

  function handleClickCapture(event: MouseEvent<HTMLDivElement>): void {
    if (showAnalytics === true) return
    if (activeContent !== ActiveContent.Canvas || selectedStep == null) return
    const target = event.target as Partial<Element>
    if (target.closest?.(STEP_NODE_MENU_SELECTOR) != null) return
    const stepId = target
      .closest?.('.react-flow__node-StepBlock')
      ?.getAttribute('data-id')
    // a tap on any other step falls through to the map, which selects it
    if (stepId == null || stepId !== selectedStep.id) return

    event.stopPropagation()
    dispatch({ type: 'SetActiveSlideAction', activeSlide: ActiveSlide.Content })
  }

  if (!loaded) return <></>

  return (
    <Box
      data-testid="ClassicMap"
      aria-hidden={!open}
      inert={!open}
      onClickCapture={handleClickCapture}
      sx={{
        position: 'fixed',
        top: toolbarHeight,
        // closed, the map is moved off screen rather than unmounted, so it
        // keeps its size, pan and zoom. Hiding it with visibility does not
        // work: React Flow sets visibility: visible on every node, which
        // shows them through a hidden parent.
        left: open ? 0 : '-200vw',
        width: '100vw',
        height: `calc(100svh - ${toolbarHeight}px)`,
        // above the map button and anything else floating over the card area
        zIndex: (theme) => theme.zIndex.fab + 1,
        backgroundColor: 'background.default',
        pointerEvents: open ? 'auto' : 'none'
      }}
    >
      <JourneyFlow />
    </Box>
  )
}
