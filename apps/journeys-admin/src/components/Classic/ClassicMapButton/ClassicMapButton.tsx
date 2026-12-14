import Fab from '@mui/material/Fab'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement } from 'react'

import { ActiveSlide, useEditor } from '@core/journeys/ui/EditorProvider'
import JourneyIcon from '@core/shared/ui/icons/Journey'

/**
 * Opens the full-screen map. It sits at the bottom right of the card and is
 * hidden while a block is selected, so it never covers that block's controls.
 */
export function ClassicMapButton(): ReactElement {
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
      size="small"
      onClick={handleClick}
      sx={{
        position: 'absolute',
        right: 4,
        bottom: 16,
        backgroundColor: 'background.paper',
        color: 'secondary.dark',
        boxShadow: 2
      }}
    >
      <JourneyIcon />
    </Fab>
  )
}
