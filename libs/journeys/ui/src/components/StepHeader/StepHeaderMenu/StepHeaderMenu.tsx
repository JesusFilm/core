import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import SvgIcon from '@mui/material/SvgIcon'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

import X2 from '@core/shared/ui/icons/X2'

import { JourneyMenuButtonIcon } from '../../../../__generated__/globalTypes'
import {
  nextActiveBlock,
  previousActiveBlock,
  useBlocks
} from '../../../libs/block'
import { useEditor } from '../../../libs/EditorProvider'
import { useJourney } from '../../../libs/JourneyProvider'
import type { JourneyProviderContext } from '../../../libs/JourneyProvider/JourneyProvider'
import { getMenuIcon } from '../utils/getMenuIcon'

export function StepHeaderMenu(): ReactElement {
  const { t } = useTranslation('libs-journeys-ui')
  const { journey, renderMode } = useJourney()
  const {
    state: { selectedStep }
  } = useEditor()
  const { menuStepBlock, menuButtonIcon } = journey ?? {}

  const router = useRouter()
  const { blockHistory } = useBlocks()

  const stepSlug = router.query.stepSlug as string

  const isMenu =
    menuStepBlock != null &&
    ((renderMode === 'preview' &&
      blockHistory.at(-1)?.id === menuStepBlock.id) ||
      selectedStep?.id === menuStepBlock.id ||
      menuStepBlock.slug === stepSlug ||
      menuStepBlock.id === stepSlug)

  let Icon: typeof SvgIcon | null =
    renderMode === 'admin' ? getMenuIcon(JourneyMenuButtonIcon.menu1) : null

  if (menuButtonIcon != null) {
    if (isMenu) {
      Icon = X2
    } else {
      Icon = getMenuIcon(menuButtonIcon)
    }
  }

  const handleClick = (): void => {
    if (journey == null || menuStepBlock == null) return
    if (renderMode === 'preview') {
      if (isMenu) previousActiveBlock()
      else nextActiveBlock({ id: menuStepBlock.id })
      return
    }

    if (isMenu) {
      void router.back()
    } else {
      const { slug, id } = menuStepBlock

      void router.push(`/${journey?.slug}/${slug ?? id}`)
    }
  }
  const isEmpty = menuButtonIcon === null && renderMode === 'admin'

  const getIconTestId = (
    Icon: typeof SvgIcon | null | undefined,
    menuButtonIcon: JourneyMenuButtonIcon | null | undefined,
    renderMode: JourneyProviderContext['renderMode']
  ): string | undefined => {
    // Check for specific icon components first
    if (Icon === X2) return 'X2Icon'

    // Check for menu button icon types
    switch (menuButtonIcon) {
      case JourneyMenuButtonIcon.chevronDown:
        return 'ChevronDownIcon'
      case JourneyMenuButtonIcon.home3:
        return 'Home3Icon'
      case JourneyMenuButtonIcon.home4:
        return 'Home4Icon'
      default:
        break
    }

    // Special case for admin render mode with null menu button icon
    if (renderMode === 'admin' && menuButtonIcon === null) {
      return 'Menu1Icon'
    }

    return undefined
  }

  return (
    <Box
      sx={{
        borderRadius: 100,
        border: isEmpty ? 'dashed' : null,
        borderWidth: 2,
        minHeight: 46,
        minWidth: 46,
        display: 'grid',
        placeItems: 'center',
        maxWidth: 'min-content',
        opacity: menuButtonIcon == null ? 0.5 : 1
      }}
      data-testid="StepHeaderMenu"
    >
      {Icon != null && (
        <>
          {(renderMode === 'default' || renderMode === 'preview') &&
          menuStepBlock != null ? (
            <IconButton
              aria-label={isMenu ? t('Close menu') : t('Open menu')}
              aria-expanded={isMenu}
              onClick={handleClick}
            >
              <Icon
                data-testid={getIconTestId(Icon, menuButtonIcon, renderMode)}
              />
            </IconButton>
          ) : (
            <Icon
              sx={{
                color: ({ palette }) =>
                  isEmpty ? palette.grey[700] : undefined
              }}
              data-testid={getIconTestId(Icon, menuButtonIcon, renderMode)}
            />
          )}
        </>
      )}
    </Box>
  )
}
