import Box from '@mui/material/Box'
import { type ReactElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { NewButtonButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewButtonButton'
import { NewImageButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewImageButton'
import { NewMultiselectButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewMultiselectButton'
import { NewRadioQuestionButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewRadioQuestionButton'
import { NewSpacerButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewSpacerButton'
import { NewTextResponseButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewTextResponseButton'
import { NewTypographyButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewTypographyButton'
import { NewVideoButton } from '../../../Editor/Slider/Settings/CanvasDetails/AddBlock/NewVideoButton'
import {
  CLASSIC_TOOLBAR_ICON_SIZE,
  CLASSIC_TOOLBAR_ITEM_MIN_WIDTH,
  CLASSIC_TOOLBAR_LABEL_FONT_SIZE,
  CLASSIC_TOOLBAR_LABEL_GAP,
  CLASSIC_TOOLBAR_LABEL_LINE_HEIGHT
} from '../constants'

/**
 * The current editor's Add Block buttons, in the same order, restyled from
 * the outside into toolbar items (icon above label). Each button keeps its
 * own create mutation and command, so nothing is reimplemented here and the
 * shared editor stays untouched.
 */
export function ClassicAddBlockItems(): ReactElement {
  const {
    state: { selectedStep }
  } = useEditor()

  const card = selectedStep?.children.find(
    (block) => block.__typename === 'CardBlock'
  )
  // a video fills the card, so it can only go on an empty one
  const hasChildBlock = (card?.children.length ?? 0) > 0

  return (
    <Box
      data-testid="ClassicAddBlockItems"
      sx={{
        display: 'flex',
        flexShrink: 0,
        height: '100%',
        '& [data-testid^="JourneysAdminButton"], & [data-testid^="JourneysAdminButton"] > .MuiBox-root':
          { flexShrink: 0, height: '100%' },
        '& .MuiCard-root, & .MuiCard-root:hover': {
          height: '100%',
          border: 'none',
          borderRadius: 0,
          backgroundColor: 'transparent'
        },
        '& .MuiCardContent-root, & .MuiCardContent-root:last-child': {
          width: 'auto',
          minWidth: CLASSIC_TOOLBAR_ITEM_MIN_WIDTH,
          px: 2,
          py: 0,
          boxSizing: 'border-box',
          justifyContent: 'center'
        },
        '& .MuiCardContent-root > .MuiStack-root': {
          flexDirection: 'column',
          gap: `${CLASSIC_TOOLBAR_LABEL_GAP}px`,
          m: 0
        },
        '& .MuiCardContent-root .MuiTypography-root': {
          typography: 'caption',
          fontSize: CLASSIC_TOOLBAR_LABEL_FONT_SIZE,
          lineHeight: `${CLASSIC_TOOLBAR_LABEL_LINE_HEIGHT}px`,
          whiteSpace: 'nowrap'
        },
        '& .MuiSvgIcon-root': { fontSize: CLASSIC_TOOLBAR_ICON_SIZE },
        '& .plus2-icon': { display: 'none' }
      }}
    >
      <NewTypographyButton />
      <NewImageButton />
      <NewVideoButton disabled={hasChildBlock} />
      <NewRadioQuestionButton />
      <NewMultiselectButton />
      <NewTextResponseButton />
      <NewButtonButton />
      <NewSpacerButton />
    </Box>
  )
}
