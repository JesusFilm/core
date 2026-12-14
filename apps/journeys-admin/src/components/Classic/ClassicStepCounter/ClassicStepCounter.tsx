import Typography from '@mui/material/Typography'
import { type ReactElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { type ClassicCardRect } from '../ClassicCardArea/utils/getClassicCardRect'

export const CLASSIC_STEP_COUNTER_HEIGHT = 16
// gap between the counter and the left edge of the screen
export const CLASSIC_STEP_COUNTER_EDGE_GAP = 16

interface ClassicStepCounterProps {
  // where the card sits in the card area
  cardRect?: ClassicCardRect
}

/**
 * The "3 / 7" position of the current card in step order. It sits in the
 * grey area left of the card, in line with the card's top edge.
 */
export function ClassicStepCounter({
  cardRect
}: ClassicStepCounterProps): ReactElement {
  const {
    state: { steps, selectedStep }
  } = useEditor()

  const index = steps?.findIndex(({ id }) => id === selectedStep?.id) ?? -1
  if (steps == null || index < 0 || cardRect == null) return <></>

  return (
    <Typography
      data-testid="ClassicStepCounter"
      variant="caption"
      sx={{
        position: 'absolute',
        left: CLASSIC_STEP_COUNTER_EDGE_GAP,
        top: cardRect.top,
        lineHeight: `${CLASSIC_STEP_COUNTER_HEIGHT}px`,
        color: 'secondary.light',
        pointerEvents: 'none',
        userSelect: 'none'
      }}
    >
      {`${index + 1} / ${steps.length}`}
    </Typography>
  )
}
