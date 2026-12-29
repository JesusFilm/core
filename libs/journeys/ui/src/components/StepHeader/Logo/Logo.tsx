import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import IconButton from '@mui/material/IconButton'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, ReactNode } from 'react'

import DiamondIcon from '@core/shared/ui/icons/Diamond'
import { NextImage } from '@core/shared/ui/NextImage'

import { blockHistoryVar, treeBlocksVar } from '../../../libs/block'
import { useJourney } from '../../../libs/JourneyProvider'

export function Logo(): ReactElement {
  const { t } = useTranslation('libs-journeys-ui')
  const { journey, renderMode } = useJourney()
  const router = useRouter()

  function handleHomeClick(): void {
    if (renderMode === 'preview') {
      const first = treeBlocksVar()[0]
      if (first) blockHistoryVar([first])
      return
    }
    const homeSlug = router.query.journeySlug as string
    if (homeSlug != null) {
      void router.push(`/${homeSlug}`)
    }
  }

  const logo = journey?.logoImageBlock
  const showLogo = logo?.src != null
  const showEmpty = !showLogo && renderMode !== 'admin'
  const isCustomizing = renderMode === 'customize'

  const children: ReactNode = showLogo ? (
    <Box
      component={isCustomizing ? 'div' : ButtonBase}
      aria-label={
        isCustomizing
          ? undefined
          : renderMode === 'admin'
            ? t('Journey Appearance')
            : t('Home')
      }
      sx={{
        width: 44,
        height: 44,
        borderRadius: '50%',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        '&.Mui-focusVisible': {
          outline: '2px solid #fff',
          outlineOffset: 2,
          boxShadow: '0 0 0 4px #000'
        }
      }}
      onClick={
        renderMode === 'admin' || isCustomizing ? undefined : handleHomeClick
      }
    >
      <NextImage
        src={logo.src ?? ''}
        alt={logo.alt}
        width={300}
        height={300}
        layout="intrinsic"
        objectFit="cover"
        sx={{
          transform: `scale(${(logo.scale ?? 100) / 100})`,
          transformOrigin: `${logo.focalLeft}% ${logo.focalTop}%`
        }}
      />
    </Box>
  ) : showEmpty ? (
    <Box
      data-testid="empty-logo"
      sx={{
        width: 44,
        height: 44
      }}
    />
  ) : (
    <IconButton
      key="default"
      disabled
      sx={{
        height: 44,
        width: 44,
        outline: 'none',
        border: '3px dashed ',
        opacity: 0.5,
        borderColor: (theme) => theme.palette.grey[700]
      }}
    >
      <DiamondIcon sx={{ color: (theme) => theme.palette.grey[700] }} />
    </IconButton>
  )

  return <Box sx={{ width: 44, height: 44 }}>{children}</Box>
}
