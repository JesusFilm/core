import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Stack from '@mui/material/Stack'
import Toolbar from '@mui/material/Toolbar'
import { ReactElement } from 'react'

import { HeaderTabButtons } from '../HeaderTabButtons'

interface BottomAppBarProps {
  bottomBarTrigger?: boolean
}

const appBarStyles = {
  backgroundImage:
    'linear-gradient(rgb(255 255 255 / 60%), rgb(255 255 255 / 26%))',
  backdropFilter: 'blur(20px) brightness(1.1)',
  WebkitBackdropFilter: 'blur(20px) brightness(1.1)'
}

export function BottomAppBar({
  bottomBarTrigger = false
}: BottomAppBarProps): ReactElement {
  return (
    <Stack
      sx={{
        display: 'flex',
        justifyContent: 'center',
        height: 80,
        position: bottomBarTrigger ? 'fixed' : 'absolute',
        top: 0,
        width: '100%',
        zIndex: 3,
        background: 'transparent',
        '&::before': {
          content: "' '",
          position: 'absolute',
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
          opacity: bottomBarTrigger ? 1 : 0,
          ...appBarStyles,
          transition: 'opacity 0.3s ease'
        }
      }}
    >
      <Container
        data-testid="HeaderBottomAppBar"
        maxWidth="xl"
        disableGutters
        sx={{
          px: 4,
          color: 'text.primary',
          background: 'transparent',
          boxShadow: 'none'
        }}
      >
        <Toolbar disableGutters>
          <Box sx={{ width: '100%' }}>
            <HeaderTabButtons />
          </Box>
        </Toolbar>
      </Container>
    </Stack>
  )
}
