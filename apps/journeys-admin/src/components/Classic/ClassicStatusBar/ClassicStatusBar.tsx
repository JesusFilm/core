import { useTheme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import Head from 'next/head'
import { type ReactElement, useEffect } from 'react'

import { CLASSIC_TOOLBAR_DARK_COLOR } from '../constants'

/**
 * Colours the phone's status bar area (the strip beside the notch with the
 * time, battery and wifi icons) to match the top toolbar, so the two read as
 * one surface.
 *
 * The browser picks that colour from the theme-color meta tag or, where it
 * ignores the tag, from the page background behind the top of the screen.
 * Both are set here, and the page background is put back on unmount so no
 * other page is affected.
 */
export function ClassicStatusBar(): ReactElement {
  const theme = useTheme()
  // the top toolbar is dark when the phone is in dark mode
  const dark = useMediaQuery('(prefers-color-scheme: dark)')
  const color = dark
    ? CLASSIC_TOOLBAR_DARK_COLOR
    : theme.palette.background.paper

  useEffect(() => {
    const html = document.documentElement
    const body = document.body
    const previousHtml = html.style.backgroundColor
    const previousBody = body.style.backgroundColor
    html.style.backgroundColor = color
    body.style.backgroundColor = color
    return () => {
      html.style.backgroundColor = previousHtml
      body.style.backgroundColor = previousBody
    }
  }, [color])

  // Every card that renders writes its own colour into the page's
  // theme-color tag (journeys-ui Card): put the toolbar's colour back each
  // time, so the browser's bar keeps matching the toolbar.
  useEffect(() => {
    function keepColor(): void {
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta != null && meta.getAttribute('content') !== color)
        meta.setAttribute('content', color)
    }
    keepColor()
    const observer = new MutationObserver(keepColor)
    observer.observe(document.head, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['content']
    })
    return () => observer.disconnect()
  }, [color])

  return (
    <Head>
      <meta key="theme-color" name="theme-color" content={color} />
    </Head>
  )
}
