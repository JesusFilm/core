import Stack from '@mui/material/Stack'
import { type ReactElement, type ReactNode } from 'react'

import { useClassicKeyboard } from '../ClassicKeyboardProvider'
import { useVisualViewportPin } from '../libs/useVisualViewportPin'

interface ClassicLayoutProps {
  children: ReactNode
}

/**
 * The classic editor's screen: one column, the height of the screen.
 *
 * While the keyboard is open it is locked to the visible area instead: as
 * tall as what the keyboard leaves on show, and moved down with it if the
 * browser pans the page. So the top toolbar stays in place and everything
 * below it fits above the keyboard, with nothing left for the page to scroll.
 *
 * The lock ends the moment the keyboard starts to close. The browser then
 * brings the page back by itself; following its position any longer would
 * leave the editor a step behind it, first too low and then jumping up.
 */
export function ClassicLayout({ children }: ClassicLayoutProps): ReactElement {
  const { keyboardOpen } = useClassicKeyboard()
  const { offsetTop, height } = useVisualViewportPin()

  return (
    <Stack
      data-testid="ClassicEditor"
      sx={{
        height: '100svh',
        overflow: 'hidden',
        backgroundColor: 'background.default'
      }}
      style={{
        height: keyboardOpen && height > 0 ? height : undefined,
        // no transform at rest: a transformed element becomes the containing
        // block of the fixed elements inside it (top toolbar, map)
        transform:
          keyboardOpen && offsetTop > 0
            ? `translateY(${offsetTop}px)`
            : undefined
      }}
    >
      {children}
    </Stack>
  )
}
