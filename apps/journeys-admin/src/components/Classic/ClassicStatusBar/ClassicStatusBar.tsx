import { useTheme } from '@mui/material/styles'
import Head from 'next/head'
import { type ReactElement, useEffect } from 'react'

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
  const color = theme.palette.background.paper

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

  return (
    <Head>
      <meta key="theme-color" name="theme-color" content={color} />
    </Head>
  )
}
