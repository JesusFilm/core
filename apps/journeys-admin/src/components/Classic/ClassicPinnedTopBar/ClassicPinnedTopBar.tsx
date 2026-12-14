import Box from '@mui/material/Box'
import { type ReactElement, type ReactNode } from 'react'

import { CLASSIC_TOOLBAR_HEIGHT } from '../constants'
import { useVisualViewportPin } from '../libs/useVisualViewportPin'

interface ClassicPinnedTopBarProps {
  children: ReactNode
}

/**
 * Keeps the top bar on screen at all times, including while the keyboard is
 * open: fixed to the page and moved down by the visual viewport's top offset.
 * An in-flow placeholder keeps the bar's room in the layout.
 *
 * Its background matches the top toolbar: browsers that tint the area around
 * their address bar from the page take the colour of a fixed element at the
 * top edge, which is this one.
 */
export function ClassicPinnedTopBar({
  children
}: ClassicPinnedTopBarProps): ReactElement {
  const offsetTop = useVisualViewportPin()

  return (
    <Box sx={{ flexShrink: 0, height: CLASSIC_TOOLBAR_HEIGHT }}>
      <Box
        data-testid="ClassicPinnedTopBar"
        sx={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 1,
          backgroundColor: 'background.paper'
        }}
        style={{
          // no transform at rest: a transformed element would become the
          // containing block of any fixed element inside the bar
          transform: offsetTop > 0 ? `translateY(${offsetTop}px)` : undefined
        }}
      >
        {children}
      </Box>
    </Box>
  )
}
