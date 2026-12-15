import Box from '@mui/material/Box'
import { ReactElement } from 'react'

import { User } from '../../../libs/auth'
import { Toolbar } from '../../Editor/Toolbar'
import {
  CLASSIC_DARK_MODE_QUERY,
  CLASSIC_TOOLBAR_BOTTOM_SPACE,
  CLASSIC_TOOLBAR_DARK_COLOR
} from '../constants'
import { useClassicToolbarHeight } from '../libs/useClassicToolbarHeight'

interface ClassicToolbarProps {
  user?: User | null
}

/**
 * The current editor's Toolbar with every button kept, restyled from the
 * outside to the classic editor's shorter height. Overriding here rather than
 * in Toolbar keeps the shared editor untouched.
 */
export function ClassicToolbar({ user }: ClassicToolbarProps): ReactElement {
  const { height, topSpace } = useClassicToolbarHeight()

  return (
    <Box
      data-testid="ClassicToolbar"
      sx={{
        flexShrink: 0,
        height,
        borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        boxSizing: 'border-box',
        '& > [data-testid="Toolbar"]': {
          height: '100%',
          px: 1,
          // the 8px taken off the toolbar's height comes from above the
          // buttons only, so the space below them is kept
          pb: `${CLASSIC_TOOLBAR_BOTTOM_SPACE}px`,
          // Chrome only: extra space above the buttons
          pt: `${topSpace}px`,
          boxSizing: 'border-box'
        },
        '& [data-testid="NextStepsLogo"]': {
          p: '6px'
        },
        '& [data-testid="NextStepsLogo"] img': {
          width: 36
        },
        // dark mode: the browser's address bar colour, with light buttons
        [CLASSIC_DARK_MODE_QUERY]: {
          borderBottomColor: 'transparent',
          color: 'rgba(255, 255, 255, 0.87)',
          '& > [data-testid="Toolbar"]': {
            backgroundColor: CLASSIC_TOOLBAR_DARK_COLOR
          },
          '& .MuiIconButton-root, & .MuiButton-root, & .MuiSvgIcon-root, & .MuiTypography-root':
            { color: 'rgba(255, 255, 255, 0.87)' },
          '& .Mui-disabled, & .Mui-disabled .MuiSvgIcon-root': {
            color: 'rgba(255, 255, 255, 0.3)'
          }
        }
      }}
    >
      <Toolbar user={user} />
    </Box>
  )
}
