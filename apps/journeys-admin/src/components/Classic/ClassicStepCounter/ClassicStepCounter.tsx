import Typography from '@mui/material/Typography'
import { type ReactElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { type ClassicCardRect } from '../ClassicCardArea/utils/getClassicCardRect'
import { useClassicKeyboard } from '../ClassicKeyboardProvider'
import { CLASSIC_STEP_COUNTER_GAP } from '../constants'

export const CLASSIC_STEP_COUNTER_HEIGHT = 16

interface ClassicStepCounterProps {
  // where the card sits in the card area
  cardRect?: ClassicCardRect
}

/**
 * The "3 / 7" position of the current card in step order. It sits in the
 * grey area left of the card, in line with the card's top edge and right
 * aligned so it ends a fixed gap before the card. Hidden while the keyboard
 * is open: the zoomed card leaves no room beside it.
 */
export function ClassicStepCounter({
  cardRect
}: ClassicStepCounterProps): ReactElement {
  const {
    state: { steps, selectedStep }
  } = useEditor()

  const { keyboardOpen } = useClassicKeyboard()

  const index = steps?.findIndex(({ id }) => id === selectedStep?.id) ?? -1
  if (steps == null || index < 0 || cardRect == null || keyboardOpen)
    return <></>

  return (
    <Typography
      data-testid="ClassicStepCounter"
      variant="caption"
      sx={{
        position: 'absolute',
        left: 0,
        width: Math.max(cardRect.left - CLASSIC_STEP_COUNTER_GAP, 0),
        textAlign: 'right',
        whiteSpace: 'nowrap',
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
