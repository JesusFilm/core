import { useQuery } from '@apollo/client/react'
import MenuList from '@mui/material/MenuList'
import { useTranslation } from 'next-i18next/pages'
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
  CLASSIC_TOOLBAR_ICON_SIZE,
  CLASSIC_TOOLBAR_ITEM_MIN_WIDTH
} from '../constants'

interface ClassicCardActionsProps {
  step: TreeBlock<StepBlock>
}

/**
 * Duplicate card and Delete card for the selected card. Both are the current
 * editor's own menu items (the map's card menu), restyled from the outside
 * into toolbar items, so their mutations and undo commands are reused as is.
 * MUI menu items must sit in a MenuList.
 *
 * Their own labels ("Duplicate Card", "Delete Card") are fixed inside those
 * components and stay as the accessible names; on screen they are swapped for
 * the short "Duplicate" and "Delete".
 */
export function ClassicCardActions({
  step
}: ClassicCardActionsProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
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
        flexShrink: 0,
        height: '100%',
        '& .MuiMenuItem-root': {
          flexShrink: 0,
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 0.5,
          height: '100%',
          minWidth: CLASSIC_TOOLBAR_ITEM_MIN_WIDTH,
          px: 2,
          py: 0,
          color: 'secondary.dark'
        },
        '& .MuiListItemIcon-root': { minWidth: 0, color: 'inherit' },
        '& .MuiListItemText-root': { flex: 'none', m: 0 },
        '& .MuiListItemText-primary': {
          // hides the component's own label
          fontSize: 0,
          lineHeight: 0,
          '&::after': {
            typography: 'caption',
            lineHeight: '16px',
            whiteSpace: 'nowrap'
          }
        },
        '& .MuiMenuItem-root:first-of-type .MuiListItemText-primary::after': {
          content: `"${t('Duplicate')}"`
        },
        '& .MuiMenuItem-root:last-of-type .MuiListItemText-primary::after': {
          content: `"${t('Delete')}"`
        },
        '& .MuiSvgIcon-root': { fontSize: CLASSIC_TOOLBAR_ICON_SIZE }
      }}
    >
      <DuplicateStep step={step} xPos={x ?? undefined} yPos={y ?? undefined} />
      <DeleteBlock variant="list-item" block={step} />
    </MenuList>
  )
}
