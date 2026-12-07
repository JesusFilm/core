import AppBar from '@mui/material/AppBar'
import IconButton from '@mui/material/IconButton'
import Toolbar from '@mui/material/Toolbar'
import Typography from '@mui/material/Typography'
import Box from '@mui/system/Box'
import NextLink from 'next/link'
import { useRouter } from 'next/router'
import { ReactElement, ReactNode, useEffect, useRef, useState } from 'react'

import ChevronLeftIcon from '@core/shared/ui/icons/ChevronLeft'

import { usePageWrapperStyles } from '../utils/usePageWrapperStyles'

export interface MainPanelHeaderProps {
  banner?: ReactNode
  onBannerHeightChange?: (height: number) => void
  title?: string
  backHref?: string
  children?: ReactNode
  backHrefHistory?: boolean
}

export function MainPanelHeader({
  banner,
  onBannerHeightChange,
  title,
  backHref,
  children,
  backHrefHistory = false
}: MainPanelHeaderProps): ReactElement {
  const { toolbar } = usePageWrapperStyles()
  const router = useRouter()
  const bannerRef = useRef<HTMLDivElement>(null)
  const [bannerHeight, setBannerHeight] = useState(0)
  useEffect(() => {
    const element = bannerRef.current
    if (!element) return
    function updateHeight(): void {
      const height = element?.getBoundingClientRect().height ?? 0
      setBannerHeight(height)
      onBannerHeightChange?.(height)
    }
    updateHeight()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateHeight)
    observer.observe(element)
    return () => observer.disconnect()
  }, [onBannerHeightChange])

  return (
    <>
      <AppBar
        color="default"
        sx={{
          position: { xs: 'fixed', md: 'sticky' },
          top: { xs: toolbar.height, md: 0 },
          width: 'inherit'
        }}
        data-testid="MainPanelHeader"
      >
        <Box ref={bannerRef}>{banner}</Box>
        <Toolbar variant={toolbar.variant}>
          {backHrefHistory ? (
            <Box onClick={() => router.back()}>
              <IconButton
                data-testid="backHref-history-button"
                edge="start"
                size="small"
                color="inherit"
                sx={{ mr: 2 }}
              >
                <ChevronLeftIcon />
              </IconButton>
            </Box>
          ) : (
            backHref != null && (
              <IconButton
                component={NextLink}
                href={backHref}
                edge="start"
                size="small"
                color="inherit"
                sx={{ mr: 2 }}
              >
                <ChevronLeftIcon />
              </IconButton>
            )
          )}
          {title != null && (
            <Typography variant="subtitle1" component="div" noWrap>
              {title}
            </Typography>
          )}
          {children}
        </Toolbar>
      </AppBar>
      {/* Reserves space beneath MainHeader on mobile - allows us to export MainPanel */}
      <Box
        sx={{
          height: `calc(${toolbar.height} + ${bannerHeight}px)`,
          flexShrink: 0,
          display: { md: 'none' }
        }}
      />
    </>
  )
}
