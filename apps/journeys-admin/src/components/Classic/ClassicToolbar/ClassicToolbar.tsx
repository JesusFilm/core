import Box from '@mui/material/Box'
import { ReactElement } from 'react'

import { User } from '../../../libs/auth'
import { Toolbar } from '../../Editor/Toolbar'
import { CLASSIC_TOOLBAR_HEIGHT } from '../constants'

interface ClassicToolbarProps {
  user?: User | null
}

/**
 * The current editor's Toolbar with every button kept, restyled from the
 * outside to the classic editor's shorter height. Overriding here rather than
 * in Toolbar keeps the shared editor untouched.
 */
export function ClassicToolbar({ user }: ClassicToolbarProps): ReactElement {
  return (
    <Box
      data-testid="ClassicToolbar"
      sx={{
        flexShrink: 0,
        height: CLASSIC_TOOLBAR_HEIGHT,
        borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        boxSizing: 'border-box',
        '& > [data-testid="Toolbar"]': {
          height: '100%',
          px: 1
        },
        '& [data-testid="NextStepsLogo"]': {
          p: '6px'
        },
        '& [data-testid="NextStepsLogo"] img': {
          width: 36
        }
      }}
    >
      <Toolbar user={user} />
    </Box>
  )
}
