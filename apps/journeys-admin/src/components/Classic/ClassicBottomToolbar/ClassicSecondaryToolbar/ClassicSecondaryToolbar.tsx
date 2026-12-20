import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement } from 'react'

import X2Icon from '@core/shared/ui/icons/X2'

import { CLASSIC_SECONDARY_TOOLBAR_HEIGHT } from '../../constants'

interface ClassicSecondaryToolbarProps {
  /** name of the property item that opened the row */
  label: string
  onClose: () => void
}

/**
 * The second row a property item opens, directly above the bottom toolbar.
 * Empty for now: it only shows that it opened and from which item. The
 * property options go here later.
 */
export function ClassicSecondaryToolbar({
  label,
  onClose
}: ClassicSecondaryToolbarProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')

  return (
    <Stack
      direction="row"
      data-testid="ClassicSecondaryToolbar"
      sx={{
        flexShrink: 0,
        height: CLASSIC_SECONDARY_TOOLBAR_HEIGHT,
        alignItems: 'center',
        justifyContent: 'space-between',
        pl: 4,
        pr: 2,
        boxSizing: 'border-box',
        backgroundColor: 'background.paper',
        borderTop: (theme) => `1px solid ${theme.palette.divider}`
      }}
    >
      <Typography variant="subtitle2" noWrap>
        {label}
      </Typography>
      <IconButton aria-label={t('Close')} onClick={onClose}>
        <X2Icon />
      </IconButton>
    </Stack>
  )
}
