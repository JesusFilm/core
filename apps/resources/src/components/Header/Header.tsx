import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import { useTheme } from '@mui/material/styles'
import SwipeableDrawer from '@mui/material/SwipeableDrawer'
import useMediaQuery from '@mui/material/useMediaQuery'
import useScrollTrigger from '@mui/material/useScrollTrigger'
import { ReactElement, useState } from 'react'

import { useFlags } from '@core/shared/ui/FlagsProvider'
import { ThemeProvider } from '@core/shared/ui/ThemeProvider'
import { ThemeMode, ThemeName } from '@core/shared/ui/themes'

import { BottomAppBar } from './BottomAppBar'
import { HeaderMenuPanel } from './HeaderMenuPanel'
import { LocalAppBar } from './LocalAppBar'

/**
 * Props for the Header component.
 * @interface HeaderProps
 */
interface HeaderProps {
  /** Flag to remove the bottom app bar with the tab buttons. */
  hideTabButtons?: boolean
}

/**
 * Header component for the application.
 *
 * Renders a responsive header with top and bottom app bars, and a swipeable drawer
 * for navigation menu. The component adapts its appearance based on screen size,
 * scroll position, and feature flags.
 *
 * @param {HeaderProps} props - Component props.
 * @returns {ReactElement} Rendered Header component.
 */
export function Header({ hideTabButtons }: HeaderProps): ReactElement {
  /** State to control the drawer open/closed state. */
  const [drawerOpen, setDrawerOpen] = useState(false)
  /** Current theme from MUI ThemeProvider. */
  const theme = useTheme()
  /** Boolean indicating if the current viewport is extra small. */
  const isXS = useMediaQuery(theme.breakpoints.only('xs'))
  /** Feature flags for strategies and journeys. */
  const { strategies, journeys } = useFlags()

  /**
   * Scroll trigger that activates based on scroll position.
   * Uses different threshold values based on screen size.
   */
  const bottomBarTrigger = useScrollTrigger({
    disableHysteresis: true,
    threshold: isXS ? 100 : 159
  })

  /** Determines if the bottom app bar should be displayed based on feature flags. */
  const shouldShowBottomAppBar =
    (strategies || journeys) && hideTabButtons !== true

  return (
    <>
      <ThemeProvider
        themeName={ThemeName.website}
        themeMode={ThemeMode.light}
        nested
      >
        <Box sx={{ background: 'background.default' }}>
          <LocalAppBar
            onMenuClick={() => setDrawerOpen((prev) => !prev)}
            menuOpen={drawerOpen}
          />
        </Box>
        {shouldShowBottomAppBar && (
          <Box sx={{ position: 'relative' }}>
            <Box data-testid="HeaderSpacer" sx={{ height: 80 }} />
            <BottomAppBar bottomBarTrigger={bottomBarTrigger} />
          </Box>
        )}
      </ThemeProvider>
      <ThemeProvider
        themeName={ThemeName.website}
        themeMode={ThemeMode.light}
        nested
      >
        <SwipeableDrawer
          anchor="right"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onOpen={() => setDrawerOpen(true)}
          slotProps={{
            backdrop: { sx: { backgroundColor: 'rgba(0, 0, 0, 0.13)' } },

            paper: {
              sx: {
                width: '100%',
                background: 'transparent',
                boxShadow: 'none',
                overflowX: 'hidden',
                overscrollBehaviorY: 'none'
              },
              onClick: () => setDrawerOpen(false)
            }
          }}
        >
          <Container
            maxWidth="xxl"
            disableGutters
            sx={{
              minHeight: '100%',
              display: 'flex',
              justifyContent: 'flex-end',
              position: 'relative'
            }}
          >
            <Box
              sx={{
                minHeight: '100%',
                width: { xs: '100%', lg: 530 }
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <HeaderMenuPanel onClose={() => setDrawerOpen(false)} />
            </Box>
          </Container>
        </SwipeableDrawer>
      </ThemeProvider>
    </>
  )
}
