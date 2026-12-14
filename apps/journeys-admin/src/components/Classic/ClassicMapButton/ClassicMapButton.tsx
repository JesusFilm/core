import Fab from '@mui/material/Fab'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement } from 'react'

import { ActiveSlide, useEditor } from '@core/journeys/ui/EditorProvider'

import { type ClassicCardRect } from '../ClassicCardArea/utils/getClassicCardRect'

import { ClassicMapIcon } from './ClassicMapIcon'

export const CLASSIC_MAP_BUTTON_SIZE = 48
// gap between the card's right edge and the button, matching the space above
// the card. It narrows only when the screen leaves less room than that.
export const CLASSIC_MAP_BUTTON_GAP = 32
// kept clear of the screen edge when the card leaves little room beside it
const CLASSIC_MAP_BUTTON_EDGE_GAP = 2

interface ClassicMapButtonProps {
  // where the card sits in the card area
  cardRect?: ClassicCardRect
  // width of the card area
  areaWidth?: number
}

/**
 * Opens the full-screen map. It sits just outside the card's bottom right
 * corner, level with the card's bottom edge, and is hidden while a block is
 * selected, so it never covers that block's controls.
 */
export function ClassicMapButton({
  cardRect,
  areaWidth = 0
}: ClassicMapButtonProps = {}): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const {
    state: { selectedBlock, activeSlide },
    dispatch
  } = useEditor()

  // a selected step is the card itself, not one of its blocks
  const blockSelected =
    selectedBlock != null && selectedBlock.__typename !== 'StepBlock'
  const mapOpen = activeSlide === ActiveSlide.JourneyFlow
  if (blockSelected || mapOpen) return <></>

  function handleClick(): void {
    dispatch({
      type: 'SetActiveSlideAction',
      activeSlide: ActiveSlide.JourneyFlow
    })
  }

  return (
    <Fab
      data-testid="ClassicMapButton"
      aria-label={t('Open map')}
      size="medium"
      onClick={handleClick}
      sx={{
        position: 'absolute',
        width: CLASSIC_MAP_BUTTON_SIZE,
        height: CLASSIC_MAP_BUTTON_SIZE,
        minHeight: CLASSIC_MAP_BUTTON_SIZE,
        ...(cardRect != null
          ? {
              // beside the card, but never past the edge of the screen
              left: Math.min(
                cardRect.right + CLASSIC_MAP_BUTTON_GAP,
                areaWidth -
                  CLASSIC_MAP_BUTTON_SIZE -
                  CLASSIC_MAP_BUTTON_EDGE_GAP
              ),
              top: cardRect.bottom - CLASSIC_MAP_BUTTON_SIZE
            }
          : { right: CLASSIC_MAP_BUTTON_EDGE_GAP, bottom: 32 }),
        backgroundColor: 'background.paper',
        color: 'secondary.dark',
        boxShadow: 2
      }}
    >
      <ClassicMapIcon />
    </Fab>
  )
}
