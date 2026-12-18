import Box from '@mui/material/Box'
import { styled } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

import { AI_ACCENT_COLOR } from '../../libs/aiColor'

interface JourneyAiEditingBadgeProps {
  variant?: 'card' | 'label' | 'icon'
  hovered?: boolean
}

const Badge = styled(Box, {
  shouldForwardProp: (prop) =>
    prop !== 'isCard' && prop !== 'isIcon' && prop !== 'hovered'
})<{ isCard: boolean; isIcon: boolean; hovered: boolean; component?: string }>(
  ({ theme, isCard, isIcon, hovered }) => ({
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: AI_ACCENT_COLOR,
    color: theme.palette.common.white,
    borderRadius: isCard ? theme.spacing(11) : theme.shape.borderRadius,
    padding: theme.spacing(isCard ? 1 : 0.5),
    paddingRight: theme.spacing(isCard && hovered ? 3 : isCard ? 1 : 0.5),
    minWidth: 0,
    flexShrink: isCard ? 1 : 0,
    transition: 'padding 0.3s ease',
    boxShadow: isCard ? '0 3px 4px 0 #0000004D' : undefined,
    ...(isIcon && {
      width: 24,
      height: 24,
      padding: 0,
      paddingRight: 0,
      justifyContent: 'center'
    })
  })
)

const Lettering = styled(Typography)<{ component?: string }>({
  width: 22,
  height: 22,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0
})

const Description = styled(Typography, {
  shouldForwardProp: (prop) => prop !== 'hovered'
})<{ hovered: boolean; component?: string }>(({ theme, hovered }) => ({
  marginLeft: theme.spacing(hovered ? 1 : 0),
  maxWidth: hovered ? 150 : 0,
  opacity: hovered ? 1 : 0,
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
  transition: 'all 0.3s ease'
}))

export function JourneyAiEditingBadge({
  variant = 'label',
  hovered = false
}: JourneyAiEditingBadgeProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const isCard = variant === 'card'
  const isIcon = variant === 'icon'

  return (
    <Badge
      component="span"
      aria-label={isIcon ? undefined : t('AI editing enabled')}
      aria-hidden={isIcon ? true : undefined}
      isCard={isCard}
      isIcon={isIcon}
      hovered={hovered}
    >
      <Lettering component="span" variant="overline2">
        AI
      </Lettering>
      {isCard && (
        <Description component="span" variant="overline2" hovered={hovered}>
          {t('editing enabled')}
        </Description>
      )}
    </Badge>
  )
}
