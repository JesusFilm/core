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
      viewBox="0 0 44 68"
      sx={{
        display: 'block',
        width: CLASSIC_DRAG_HANDLE_WIDTH,
        height: CLASSIC_DRAG_HANDLE_HEIGHT,
        overflow: 'visible',
        fill: 'none',
        // the same colour as the quick controls' icons
        color: 'action.active',
        filter: 'drop-shadow(0px 1px 3px rgba(0, 0, 0, 0.25))',
        '& .ClassicDragHandleShape-body': {
          fill: (theme) => theme.palette.background.paper
        }
      }}
    >
      <rect
        className="ClassicDragHandleShape-body"
        width="44"
        height="68"
        rx="22"
      />
      <path
        d="M16 25l6-6 6 6M16 43l6 6 6-6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SvgIcon>
  )
}
