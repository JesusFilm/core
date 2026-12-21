import { useQuery } from '@apollo/client/react'
import MenuList from '@mui/material/MenuList'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import { useJourney } from '@core/journeys/ui/JourneyProvider'

import { BlockFields_StepBlock as StepBlock } from '../../../../../__generated__/BlockFields'
import {
  GetStepBlocksWithPosition,
  GetStepBlocksWithPositionVariables
} from '../../../../../__generated__/GetStepBlocksWithPosition'
import { DeleteBlock } from '../../../Editor/Slider/Content/Canvas/QuickControls/DeleteBlock'
import { GET_STEP_BLOCKS_WITH_POSITION } from '../../../Editor/Slider/JourneyFlow/JourneyFlow'
import { DuplicateStep } from '../../../Editor/Slider/JourneyFlow/nodes/StepBlockNode/StepBlockNodeMenu/DuplicateStep'
import {
  CLASSIC_QUICK_CONTROL_GAP,
  CLASSIC_QUICK_CONTROL_SIZE
} from '../constants'

interface ClassicCardActionsProps {
  step: TreeBlock<StepBlock>
}

/**
 * Duplicate card and Delete card for the selected card, as quick controls.
 * Both are the current editor's own components, so their mutations and undo
 * commands are reused as is. Duplicate is the map's card menu item, restyled
 * from the outside into an icon button: its "Duplicate Card" label stays as
 * the accessible name but is not shown. MUI menu items must sit in a
 * MenuList.
 */
export function ClassicCardActions({
  step
}: ClassicCardActionsProps): ReactElement {
  const { journey } = useJourney()
  // the copy is placed on the map beside the card it was made from
  const { data } = useQuery<
    GetStepBlocksWithPosition,
    GetStepBlocksWithPositionVariables
  >(GET_STEP_BLOCKS_WITH_POSITION, {
    variables: { journeyIds: journey?.id != null ? [journey.id] : undefined },
    skip: journey?.id == null
  })
  const position = data?.blocks.find(
    (block) => block.__typename === 'StepBlock' && block.id === step.id
  )
  const { x, y } =
    position?.__typename === 'StepBlock' ? position : { x: null, y: null }

  return (
    <MenuList
      disablePadding
      data-testid="ClassicCardActions"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: `${CLASSIC_QUICK_CONTROL_GAP}px`,
        '& .MuiMenuItem-root': {
          justifyContent: 'center',
          width: CLASSIC_QUICK_CONTROL_SIZE,
          height: CLASSIC_QUICK_CONTROL_SIZE,
          minHeight: 0,
          p: 0,
          borderRadius: '50%',
          color: 'action.active'
        },
        '& .MuiListItemIcon-root': { minWidth: 0, color: 'inherit' },
        // kept for screen readers, not shown
        '& .MuiListItemText-root': {
          position: 'absolute',
          width: '1px',
          height: '1px',
          m: 0,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap'
        }
      }}
    >
      <DuplicateStep step={step} xPos={x ?? undefined} yPos={y ?? undefined} />
      <DeleteBlock variant="button" block={step} />
    </MenuList>
  )
}
