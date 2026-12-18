import Button from '@mui/material/Button'
import { alpha, darken, styled } from '@mui/material/styles'

import { AI_ACCENT_COLOR } from '../../libs/aiColor'

export const AiButton = styled(Button)(({ theme, variant }) => ({
  '&:not(.Mui-disabled)': {
    color:
      variant === 'contained' ? theme.palette.common.white : AI_ACCENT_COLOR,
    backgroundColor: variant === 'contained' ? AI_ACCENT_COLOR : undefined,
    '&:hover': {
      backgroundColor:
        variant === 'contained'
          ? darken(AI_ACCENT_COLOR, 0.2)
          : alpha(AI_ACCENT_COLOR, theme.palette.action.hoverOpacity)
    }
  }
}))
