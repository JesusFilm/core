import SvgIcon from '@mui/material/SvgIcon'
import { type ReactElement } from 'react'

import {
  CLASSIC_DRAG_HANDLE_HEIGHT,
  CLASSIC_DRAG_HANDLE_WIDTH
} from '../constants'

/**
 * How the drag handle looks: a round end above and below a narrow waist,
 * with an arrow in each end, so it reads as something to hold and move up or
 * down rather than as a button to press.
 */
export function ClassicDragHandleShape(): ReactElement {
  return (
    <SvgIcon
      viewBox="0 0 32 64"
      sx={{
        display: 'block',
        width: CLASSIC_DRAG_HANDLE_WIDTH,
        height: CLASSIC_DRAG_HANDLE_HEIGHT,
        overflow: 'visible',
        fill: 'none',
        color: 'secondary.dark',
        filter: 'drop-shadow(0px 1px 3px rgba(0, 0, 0, 0.25))',
        '& .ClassicDragHandleShape-body': {
          fill: (theme) => theme.palette.background.paper
        }
      }}
    >
      <path
        className="ClassicDragHandleShape-body"
        d="M2 16a14 14 0 0 1 28 0c0 9-7 9-7 16s7 7 7 16a14 14 0 0 1-28 0c0-9 7-9 7-16s-7-7-7-16z"
      />
      <path
        d="M11 18l5-5 5 5M11 46l5 5 5-5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16 28v8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.4"
      />
    </SvgIcon>
  )
}
