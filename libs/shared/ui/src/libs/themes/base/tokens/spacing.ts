'use client'

import { ThemeOptions, createTheme } from '@mui/material/styles'

export const baseSpacing: Required<Pick<ThemeOptions, 'spacing'>> = {
  spacing: 4
}

export const spacingThemeToken = createTheme(baseSpacing)
