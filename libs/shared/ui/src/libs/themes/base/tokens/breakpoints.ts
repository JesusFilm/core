import { Breakpoint, BreakpointsOptions } from '@mui/material/styles'
// eslint-disable-next-line no-restricted-imports
import { createBreakpoints } from '@mui/system'

declare module '@mui/material/styles' {
  interface BreakpointOverrides {
    xxl: true
  }
}

const minWidths: { [key in Breakpoint]: number } = {
  xs: 0,
  sm: 568,
  md: 600,
  lg: 961,
  xl: 1200,
  xxl: 1400
}

const minHeights: { [key in Breakpoint]: number } = {
  xs: 0,
  sm: 0,
  md: 600,
  lg: 600,
  xl: 600,
  xxl: 600
}

const maxWidths: { [key in Breakpoint]: number } = {
  xs: minWidths.sm - 1,
  sm: minWidths.md - 1,
  md: minWidths.lg - 1,
  lg: minWidths.xl - 1,
  xl: minWidths.xxl - 1,
  xxl: 9999
}

const breakpointKeys = Object.keys(minWidths) as Breakpoint[]

const up = (key: Breakpoint | number): string => {
  const minWidth = typeof key === 'number' ? key : minWidths[key]
  const minHeight =
    typeof key === 'number'
      ? key < minWidths.md
        ? minHeights.sm
        : minHeights.md
      : minHeights[key]

  return `@media (min-width:${minWidth}px) and (min-height:${minHeight}px)`
}

const only = (key: Breakpoint): string => {
  const minWidth = minWidths[key]
  const maxWidth = maxWidths[key]
  const minHeight = minHeights[key]

  const defaultBreakpointCheck = `(min-width: ${minWidth}px) and (max-width: ${maxWidth}px) and (min-height:${minHeight}px)`

  const overlappingMobileCheck =
    key === 'sm'
      ? `(min-width: ${minWidths.md}px) and (max-width: 9999px) and (max-height: ${minHeights.md}px), `
      : ''

  return `@media ${overlappingMobileCheck}${defaultBreakpointCheck}`
}

type BaseBreakpoints = Required<
  Omit<BreakpointsOptions, 'between' | 'not' | 'step' | 'unit'>
>

const breakpoints: BaseBreakpoints = createBreakpoints({
  values: minWidths,
  keys: breakpointKeys,
  unit: 'px',
  up,
  only,
  between: undefined
})

export const baseBreakpoints: { breakpoints: BaseBreakpoints } = {
  breakpoints
}
