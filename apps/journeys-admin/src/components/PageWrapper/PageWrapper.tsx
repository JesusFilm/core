import Box from '@mui/material/Box'
import Fade from '@mui/material/Fade'
import Stack from '@mui/material/Stack'
import { useTheme } from '@mui/material/styles'
import { useRouter } from 'next/router'
import { ReactElement, ReactNode, useRef, useState } from 'react'
import { use100vh } from 'react-div-100vh'

import { User } from '../../libs/auth'
import { PageProvider, PageState } from '../../libs/PageWrapperProvider'
import { HelpScoutBeacon } from '../HelpScoutBeacon'

import { AppHeader } from './AppHeader'
import { MainPanelBody } from './MainPanelBody'
import { MainPanelHeader } from './MainPanelHeader'
import { NavigationDrawer } from './NavigationDrawer'
import { SidePanel } from './SidePanel'
import { usePageWrapperStyles } from './utils/usePageWrapperStyles'
import { useScrollToTopOnPathChange } from './utils/useScrollToTopOnPathChange'

interface PageWrapperProps {
  showAppHeader?: boolean
  title?: string
  showMainHeader?: boolean
  showNavBar?: boolean
  fadeInNavBar?: boolean
  backHref?: string
  backHrefHistory?: boolean
  mainBodyOverlay?: ReactNode
  mainHeaderChildren?: ReactNode
  mainBodyPadding?: boolean
  children?: ReactNode
  bottomPanelChildren?: ReactNode
  sidePanelTitle?: ReactNode
  /**
   * Add default side panel padding and border by wrapping components with `SidePanelContainer`
   */
  sidePanelChildren?: ReactNode
  // Either render default SidePanel with sidePanelChildren
  // Or render customSidePanel
  customSidePanel?: ReactNode
  user?: User | null
  initialState?: Partial<PageState>
  background?: string
  backgroundColor?: string
}

export function PageWrapper({
  showAppHeader = true,
  title,
  showMainHeader = true,
  showNavBar = true,
  fadeInNavBar = false,
  backHref,
  backHrefHistory,
  mainBodyOverlay,
  mainHeaderChildren,
  mainBodyPadding = true,
  children,
  bottomPanelChildren,
  sidePanelTitle = '',
  sidePanelChildren,
  customSidePanel,
  user,
  initialState,
  background,
  backgroundColor
}: PageWrapperProps): ReactElement {
  const [open, setOpen] = useState<boolean>(false)
  const theme = useTheme()
  const viewportHeight = use100vh()
  const { navbar, toolbar, bottomPanel, sidePanel } = usePageWrapperStyles()
  const router = useRouter()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const mainPanelBodyRef = useRef<HTMLDivElement>(null)
  useScrollToTopOnPathChange([wrapperRef, mainPanelBodyRef])

  const userInfo = {
    name: user?.displayName ?? '',
    email: user?.email ?? ''
  }

  return (
    <PageProvider initialState={initialState}>
      <Box
        ref={wrapperRef}
        sx={{
          height: viewportHeight ?? '100vh',
          minHeight: '-webkit-fill-available',
          [theme.breakpoints.down('md')]: { overflowY: 'auto' },
          overflow: 'hidden'
        }}
        data-testid="JourneysAdminPageWrapper"
      >
        <Stack direction={{ md: 'row' }} sx={{ height: 'inherit' }}>
          {showNavBar && (
            <Box
              sx={{
                minWidth: navbar.width,
                backgroundColor: backgroundColor ?? 'background.default'
              }}
            >
              <Fade in appear={fadeInNavBar} timeout={500}>
                <Box>
                  <NavigationDrawer
                    open={open}
                    onClose={setOpen}
                    user={user}
                    selectedPage={router?.pathname?.split('/')[1]}
                  />
                </Box>
              </Fade>
            </Box>
          )}

          <Stack
            data-ai-setup-banner-region
            direction={{ xs: 'column', md: 'row' }}
            sx={{
              position: 'relative',
              flexGrow: 1,
              backgroundColor: backgroundColor ?? 'background.default',
              ...(background != null && { background }),
              minWidth: 0,
              width: {
                xs: '100%',
                md: showNavBar ? `calc(100% - ${navbar.width})` : '100%'
              },
              pt: { xs: showAppHeader ? toolbar.height : 0, md: 0 },

              pb: {
                xs: bottomPanelChildren != null ? bottomPanel.height : 0,
                md: 0
              }
            }}
          >
            {showAppHeader && (
              <>
                <AppHeader onClick={() => setOpen(!open)} user={user} />
                <Box
                  sx={{
                    position: 'fixed',
                    bottom: 'calc(16px + var(--ai-setup-overlay-height, 0px))',
                    right: 16,
                    // Below modals (1300) so FAB doesn't overlap dialog buttons (NES-1474)
                    zIndex: (theme) => theme.zIndex.fab
                  }}
                >
                  <HelpScoutBeacon variant="fab" userInfo={userInfo} />
                </Box>
              </>
            )}

            <Stack
              component="main"
              sx={{
                flexGrow: 1,

                width: {
                  xs: 'inherit',
                  md: showNavBar ? `calc(100vw - ${navbar.width})` : '100vw'
                },

                height: '100%'
              }}
            >
              {showMainHeader && (
                <MainPanelHeader
                  title={title}
                  backHref={backHref}
                  backHrefHistory={backHrefHistory}
                >
                  {mainHeaderChildren}
                </MainPanelHeader>
              )}
              <Stack
                sx={{
                  width: {
                    xs: 'inherit',
                    md:
                      sidePanelChildren != null || customSidePanel != null
                        ? showNavBar
                          ? `calc(100vw - ${navbar.width} - ${sidePanel.width})`
                          : `calc(100vw - ${sidePanel.width})`
                        : showNavBar
                          ? `calc(100vw - ${navbar.width})`
                          : '100vw'
                  },
                  position: 'relative',
                  minHeight: 0,
                  height: showMainHeader
                    ? `calc(100% - ${toolbar.height})`
                    : '100%'
                }}
              >
                <MainPanelBody
                  ref={mainPanelBodyRef}
                  mainBodyPadding={mainBodyPadding}
                  bottomPanelChildren={bottomPanelChildren}
                >
                  {children}
                </MainPanelBody>
              </Stack>
            </Stack>
            {sidePanelChildren != null && (
              <SidePanel title={sidePanelTitle}>{sidePanelChildren}</SidePanel>
            )}
            {customSidePanel != null && customSidePanel}
            {mainBodyOverlay}
          </Stack>
        </Stack>
      </Box>
    </PageProvider>
  )
}
