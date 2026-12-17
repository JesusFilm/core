import MuiFab from '@mui/material/Fab'
import type { Theme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import Zoom from '@mui/material/Zoom'
import { useTranslation } from 'next-i18next/pages'
import type { MouseEvent, ReactElement } from 'react'

import type { TreeBlock } from '@core/journeys/ui/block'
import {
  ActiveCanvasDetailsDrawer,
  ActiveContent,
  ActiveSlide,
  useEditor
} from '@core/journeys/ui/EditorProvider'
import Plus2Icon from '@core/shared/ui/icons/Plus2'

import type { BlockFields_CardBlock as CardBlock } from '../../../../__generated__/BlockFields'
import { useEditorLayout } from '../EditorLayoutContext'

interface FabProps {
  variant?: 'mobile' | 'canvas'
}

export function Fab({ variant }: FabProps): ReactElement {
  const {
    state: {
      activeCanvasDetailsDrawer,
      selectedStep,
      steps,
      activeSlide,
      activeContent,
      showAnalytics
    },
    dispatch
  } = useEditor()
  const { t } = useTranslation('apps-journeys-admin')
  const mdUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('md'))
  const { isLayered } = useEditorLayout()

  if (activeContent == null) {
    dispatch({
      type: 'SetActiveContentAction',
      activeContent: ActiveContent.Canvas
    })
  }

  function handleAddFab(event: MouseEvent): void {
    event.stopPropagation()
    dispatch({
      type: 'SetSelectedBlockAction',
      selectedBlock: selectedStep
    })
    dispatch({
      type: 'SetActiveSlideAction',
      activeSlide: isLayered || !mdUp ? ActiveSlide.Drawer : ActiveSlide.Content
    })
    dispatch({
      type: 'SetActiveCanvasDetailsDrawerAction',
      activeCanvasDetailsDrawer:
        activeCanvasDetailsDrawer === ActiveCanvasDetailsDrawer.AddBlock
          ? ActiveCanvasDetailsDrawer.Properties
          : ActiveCanvasDetailsDrawer.AddBlock
    })
  }

  const cardBlock = selectedStep?.children.find(
    (block) => block.__typename === 'CardBlock'
  ) as TreeBlock<CardBlock>
  const videoBlock = cardBlock?.children?.find(
    (block) =>
      block.__typename === 'VideoBlock' && cardBlock.coverBlockId !== block.id
  )

  const disabled = steps == null || videoBlock != null || showAnalytics === true

  const fabIn =
    variant === 'mobile'
      ? !mdUp &&
        activeContent === ActiveContent.Canvas &&
        activeSlide === ActiveSlide.Content
      : mdUp && activeContent === ActiveContent.Canvas

  return (
    <Zoom in={fabIn} unmountOnExit data-testid="Fab">
      <MuiFab
        variant={mdUp ? 'extended' : 'circular'}
        size="large"
        color="primary"
        disabled={disabled}
        sx={{
          position: { xs: 'absolute', md: 'relative' },
          bottom: {
            xs: 'calc(16px + var(--ai-setup-overlay-height, 0px))',
            md: 'auto'
          },
          right: { xs: 16, md: 'auto' },
          fontWeight: 'bold'
        }}
        onClick={handleAddFab}
      >
        <Plus2Icon sx={{ mr: { xs: 0, md: 3 } }} />
        {mdUp ? t('Add Block') : ''}
      </MuiFab>
    </Zoom>
  )
}
