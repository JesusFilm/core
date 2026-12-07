import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

interface JourneyAiEditingBadgeProps {
  variant?: 'card' | 'label'
  hovered?: boolean
}

export function JourneyAiEditingBadge({
  variant = 'label',
  hovered = false
}: JourneyAiEditingBadgeProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const isCard = variant === 'card'

  return (
    <Box
      component="span"
      aria-label={t('AI editing enabled')}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        backgroundColor: '#202020',
        color: 'common.white',
        borderRadius: isCard ? 11 : 1,
        p: isCard ? 1 : 0.5,
        pr: isCard && hovered ? 3 : isCard ? 1 : 0.5,
        minWidth: 0,
        flexShrink: isCard ? 1 : 0,
        transition: 'padding 0.3s ease',
        boxShadow: isCard ? '0 3px 4px 0 #0000004D' : undefined
      }}
    >
      <Typography
        component="span"
        sx={{
          width: 22,
          height: 22,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          typography: 'overline2',
          flexShrink: 0
        }}
      >
        AI
      </Typography>
      {isCard && (
        <Typography
          component="span"
          sx={{
            ml: hovered ? 1 : 0,
            maxWidth: hovered ? 150 : 0,
            opacity: hovered ? 1 : 0,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
            typography: 'overline2',
            transition: 'all 0.3s ease'
          }}
        >
          {t('AI editing enabled')}
        </Typography>
      )}
    </Box>
  )
}
