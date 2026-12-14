import Typography from '@mui/material/Typography'
import { type ReactElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import {
  CARD_HEIGHT,
  CARD_WIDTH
} from '../../Editor/Slider/Content/Canvas/utils/calculateDimensions'
import { calculateClassicScale } from '../ClassicCanvas/utils/calculateClassicScale'

export const CLASSIC_STEP_COUNTER_HEIGHT = 14

interface ClassicStepCounterProps {
  // size of the card area the card is centred in
  width: number
  height: number
}

/**
 * The "3 / 7" position of the current card in step order. It sits in the
 * grey area just above the card, lined up with the card's left edge.
 */
export function ClassicStepCounter({
  width,
  height
}: ClassicStepCounterProps): ReactElement {
  const {
    state: { steps, selectedStep }
  } = useEditor()

  const index = steps?.findIndex(({ id }) => id === selectedStep?.id) ?? -1
  const scale = calculateClassicScale({ width, height })
  if (steps == null || index < 0 || scale <= 0) return <></>

  return (
    <Typography
      data-testid="ClassicStepCounter"
      variant="caption"
      sx={{
        position: 'absolute',
        left: (width - CARD_WIDTH * scale) / 2,
        top: Math.max(
          (height - CARD_HEIGHT * scale) / 2 - CLASSIC_STEP_COUNTER_HEIGHT - 1,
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
