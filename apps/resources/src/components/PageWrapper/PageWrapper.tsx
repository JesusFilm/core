import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import { ReactElement, ReactNode } from 'react'
// Used to resolve dynamic viewport height on Safari
import Div100vh from 'react-div-100vh'

import { Footer } from '../Footer'
import { Header } from '../Header'

interface PageWrapperProps {
  children?: ReactNode
  hideHeaderTabButtons?: boolean
}

export function PageWrapper({
  children,
  hideHeaderTabButtons
}: PageWrapperProps): ReactElement {
  return (
    <Div100vh>
      <Header hideTabButtons={hideHeaderTabButtons} />
      <Stack
        sx={{
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          overflowX: 'clip'
        }}
      >
        <Box sx={{ flexGrow: 1 }}>{children}</Box>
        <Footer />
      </Stack>
    </Div100vh>
  )
}
