import Box from '@mui/material/Box'
import { type ReactElement, type ReactNode } from 'react'

import {
  CLASSIC_DARK_MODE_QUERY,
  CLASSIC_TOOLBAR_DARK_COLOR
} from '../constants'
import { useClassicToolbarHeight } from '../libs/useClassicToolbarHeight'

interface ClassicPinnedTopBarProps {
  children: ReactNode
}

/**
 * The top bar, fixed to the top of the screen over an in-flow placeholder
 * that keeps its room in the layout. ClassicLayout moves the whole editor
 * with the visible area, which carries this bar with it, so it stays on
 * screen while the keyboard is open.
 *
 * Its background matches the top toolbar: browsers that tint the area around
 * their address bar from the page take the colour of a fixed element at the
 * top edge, which is this one.
 */
export function ClassicPinnedTopBar({
  children
}: ClassicPinnedTopBarProps): ReactElement {
  const { height } = useClassicToolbarHeight()

  return (
    <Box sx={{ flexShrink: 0, height }}>
      <Box
        data-testid="ClassicPinnedTopBar"
        sx={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 1,
          backgroundColor: 'background.paper',
          [CLASSIC_DARK_MODE_QUERY]: {
            backgroundColor: CLASSIC_TOOLBAR_DARK_COLOR
          }
        }}
      >
        {children}
      </Box>
    </Box>
  )
}
