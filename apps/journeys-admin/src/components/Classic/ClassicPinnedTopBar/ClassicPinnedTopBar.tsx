import Box from '@mui/material/Box'
import { type ReactElement, type ReactNode } from 'react'

import { CLASSIC_TOOLBAR_HEIGHT } from '../constants'
import { useVisualViewportPin } from '../libs/useVisualViewportPin'

// How long the bar takes to fade back in once the viewport has settled
const FADE_IN_DURATION = 160

interface ClassicPinnedTopBarProps {
  children: ReactNode
}

/**
 * Keeps the top bar at the top of the visible area while the keyboard is
 * open: fixed to the page, moved down by the visual viewport's top offset,
 * hidden while the viewport moves and faded back in once it is still. An
 * in-flow placeholder keeps the bar's room in the layout.
 */
export function ClassicPinnedTopBar({
  children
}: ClassicPinnedTopBarProps): ReactElement {
  const { offsetTop, settling } = useVisualViewportPin()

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
          backgroundColor: 'background.default'
        }}
        style={{
          // no transform at rest: a transformed element would become the
          // containing block of any fixed element inside the bar
          transform: offsetTop > 0 ? `translateY(${offsetTop}px)` : undefined,
          opacity: settling ? 0 : 1,
          transition: settling ? 'none' : `opacity ${FADE_IN_DURATION}ms ease`
        }}
      >
        {children}
      </Box>
    </Box>
  )
}
