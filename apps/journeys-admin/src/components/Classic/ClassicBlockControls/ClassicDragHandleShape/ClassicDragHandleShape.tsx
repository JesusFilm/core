import SvgIcon from '@mui/material/SvgIcon'
import { type ReactElement } from 'react'

import {
  CLASSIC_DRAG_HANDLE_HEIGHT,
  CLASSIC_DRAG_HANDLE_WIDTH
} from '../constants'

/**
 * How the drag handle looks: an upright oval with an arrow pointing up and
 * one pointing down, so it reads as something to hold and move up or down
 * rather than as a button to press.
 */
export function ClassicDragHandleShape(): ReactElement {
  return (
    <SvgIcon
      viewBox="0 0 48 72"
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
      <rect
        className="ClassicDragHandleShape-body"
        width="48"
        height="72"
        rx="24"
      />
      <path
        d="M18 27l6-6 6 6M18 45l6 6 6-6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SvgIcon>
  )
}
