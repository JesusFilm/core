import Typography from '@mui/material/Typography'
import { type ReactElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { type ClassicCardRect } from '../ClassicCardArea/utils/getClassicCardRect'

export const CLASSIC_STEP_COUNTER_HEIGHT = 16
// gap between the counter and the card, clear of the card's selection outline
export const CLASSIC_STEP_COUNTER_GAP = 8

interface ClassicStepCounterProps {
  // where the card sits in the card area
  cardRect?: ClassicCardRect
}

/**
 * The "3 / 7" position of the current card in step order. It sits in the
 * grey area just above the card, lined up with the card's left edge.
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
        left: cardRect.left,
        top: Math.max(
          cardRect.top - CLASSIC_STEP_COUNTER_HEIGHT - CLASSIC_STEP_COUNTER_GAP,
          0
        ),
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
