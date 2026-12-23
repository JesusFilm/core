'use client'

import { createTheme } from '@mui/material/styles'

import { adminColorsLight } from './tokens/colors'
import { adminComponents } from './tokens/components'
import { adminSpacing } from './tokens/spacing'
import { adminTypography } from './tokens/typography'

export const adminTheme = {
  ...adminColorsLight,
  ...adminComponents,
  ...adminTypography,
  ...adminSpacing
}

export const adminLight = createTheme(adminTheme)
