import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import { type ReactElement } from 'react'

import {
  CLASSIC_TOOLBAR_ICON_SIZE,
  CLASSIC_TOOLBAR_ITEM_MIN_WIDTH,
  CLASSIC_TOOLBAR_LABEL_FONT_SIZE,
  CLASSIC_TOOLBAR_LABEL_GAP,
  CLASSIC_TOOLBAR_LABEL_LINE_HEIGHT,
  CLASSIC_TOOLBAR_SECTION_WIDTH
} from '../constants'

interface ClassicToolbarItemProps {
  icon: ReactElement
  /** shown under the icon; leave out for an icon-only item */
  label?: string
  /** read by screen readers when there is no visible label */
  ariaLabel?: string
  selected?: boolean
  /** the same width whatever the label, which is cut short if it is too long */
  fixedWidth?: boolean
  onClick: () => void
  testId?: string
}

/** One bottom toolbar item: a small icon above a one-line label. */
export function ClassicToolbarItem({
  icon,
  label,
  ariaLabel,
  selected,
  fixedWidth = false,
  onClick,
  testId
}: ClassicToolbarItemProps): ReactElement {
  return (
    <ButtonBase
      aria-label={ariaLabel}
      aria-pressed={selected}
      onClick={onClick}
      // keep focus (and the keyboard state) where it is
      onMouseDown={(event) => event.preventDefault()}
      data-testid={testId}
      sx={{
        flexShrink: 0,
        flexDirection: 'column',
        gap: `${CLASSIC_TOOLBAR_LABEL_GAP}px`,
        height: '100%',
        ...(fixedWidth
          ? { width: CLASSIC_TOOLBAR_SECTION_WIDTH, px: 0.5 }
          : { minWidth: CLASSIC_TOOLBAR_ITEM_MIN_WIDTH, px: 2 }),
        color: selected === true ? 'primary.main' : 'secondary.dark',
        '& .MuiSvgIcon-root': { fontSize: CLASSIC_TOOLBAR_ICON_SIZE }
      }}
    >
      {icon}
      {label != null && (
        <Typography
          variant="caption"
          noWrap
          sx={{
            maxWidth: '100%',
            fontSize: CLASSIC_TOOLBAR_LABEL_FONT_SIZE,
            lineHeight: `${CLASSIC_TOOLBAR_LABEL_LINE_HEIGHT}px`
          }}
        >
          {label}
        </Typography>
      )}
    </ButtonBase>
  )
}
