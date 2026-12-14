import { type TFunction } from 'next-i18next/pages'
import { type ReactElement } from 'react'

import { type TreeBlock } from '@core/journeys/ui/block'
import ActivityIcon from '@core/shared/ui/icons/Activity'
import AlertCircleIcon from '@core/shared/ui/icons/AlertCircle'
import AlignLeftIcon from '@core/shared/ui/icons/AlignLeft'
import Crop169Icon from '@core/shared/ui/icons/Crop169'
import FlexAlignBottom1Icon from '@core/shared/ui/icons/FlexAlignBottom1'
import Image3Icon from '@core/shared/ui/icons/Image3'
import InformationCircleContainedIcon from '@core/shared/ui/icons/InformationCircleContained'
import LineNumbersIcon from '@core/shared/ui/icons/LineNumbers'
import LinkIcon from '@core/shared/ui/icons/Link'
import MessageChat1Icon from '@core/shared/ui/icons/MessageChat1'
import PaletteIcon from '@core/shared/ui/icons/Palette'
import Play1Icon from '@core/shared/ui/icons/Play1'
import SpaceHorizontalIcon from '@core/shared/ui/icons/SpaceHorizontal'
import Sun2Icon from '@core/shared/ui/icons/Sun2'
import TextInput1Icon from '@core/shared/ui/icons/TextInput1'
import TransformIcon from '@core/shared/ui/icons/Transform'
import Type2Icon from '@core/shared/ui/icons/Type2'
import VideoOnIcon from '@core/shared/ui/icons/VideoOn'

export interface ClassicSection {
  /**
   * The same id the section's accordion has in the current editor's
   * Properties panel, so the two can be tied together later.
   */
  id: string
  label: string
  icon: ReactElement
}

interface ClassicSectionOptions {
  t: TFunction
  /** Tracking applies to templates, or when the tracking flag is on */
  showTracking: boolean
  /** AI chat applies when its flag is on */
  showAiChat: boolean
}

/**
 * The property sections the bottom toolbar lists for a block. They mirror the
 * accordions of the current editor's Properties panel
 * (Editor/Slider/Settings/CanvasDetails/Properties/blocks/*): same names and
 * same order for every block type. The card is the exception: its order is
 * the classic editor's own (Background, Filter, Style, Layout, then Tracking
 * and AI chat when they apply).
 */
export function getClassicSections(
  block: TreeBlock | undefined,
  { t, showTracking, showAiChat }: ClassicSectionOptions
): ClassicSection[] {
  if (block == null) return []
  const { id } = block

  const tracking: ClassicSection[] = showTracking
    ? [
        {
          id: `${id}-event-label`,
          label: t('Tracking'),
          icon: <ActivityIcon />
        }
      ]
    : []

  switch (block.__typename) {
    case 'CardBlock': {
      const coverBlock = block.children.find(
        (child) => child.id === block.coverBlockId
      )
      return [
        {
          id: `${id}-cover-block`,
          label: t('Background'),
          icon:
            coverBlock?.__typename === 'VideoBlock' ? (
              <VideoOnIcon />
            ) : (
              <Image3Icon />
            )
        },
        {
          id: `${id}-background-color`,
          label: t('Filter'),
          icon: <PaletteIcon />
        },
        { id: `${id}-theme-mode`, label: t('Style'), icon: <Sun2Icon /> },
        {
          id: `${id}-layout`,
          label: t('Layout'),
          icon: <FlexAlignBottom1Icon />
        },
        ...tracking,
        ...(showAiChat
          ? [
              {
                id: `${id}-chat-assistant`,
                label: t('AI chat'),
                icon: <MessageChat1Icon />
              }
            ]
          : [])
      ]
    }
    case 'TypographyBlock':
      return [
        {
          id: `${id}-typography-variant`,
          label: t('Text Variant'),
          icon: <Type2Icon />
        },
        {
          id: `${id}-typography-color`,
          label: t('Color'),
          icon: <PaletteIcon />
        },
        {
          id: `${id}-typography-alignment`,
          label: t('Text Alignment'),
          icon: <AlignLeftIcon />
        }
      ]
    case 'ButtonBlock':
      return [
        ...tracking,
        { id: `${id}-button-action`, label: t('Action'), icon: <LinkIcon /> },
        { id: `${id}-button-color`, label: t('Color'), icon: <PaletteIcon /> },
        {
          id: `${id}-button-size`,
          label: t('Button Size'),
          icon: <SpaceHorizontalIcon />
        },
        {
          id: `${id}-button-alignment`,
          label: t('Alignment'),
          icon: <AlignLeftIcon />
        },
        {
          id: `${id}-button-variant`,
          label: t('Variant'),
          icon: <TransformIcon />
        },
        {
          id: `${id}-button-leading-icon`,
          label: t('Leading Icon'),
          icon: <AlertCircleIcon />
        },
        {
          id: `${id}-button-trailing-icon`,
          label: t('Trailing Icon'),
          icon: <AlertCircleIcon />
        }
      ]
    case 'VideoBlock':
      return [
        ...tracking,
        { id: `${id}-video-action`, label: t('Action'), icon: <LinkIcon /> },
        {
          id: `${id}-video-options`,
          label: t('Video Source'),
          icon: <Play1Icon />
        }
      ]
    case 'ImageBlock':
      return [
        {
          id: `${id}-image-options`,
          label: t('Image Source'),
          icon: <Image3Icon />
        }
      ]
    case 'RadioQuestionBlock':
      return [
        {
          id: `PollVariants-${id}`,
          label: t('Poll Variants'),
          icon: <LineNumbersIcon />
        }
      ]
    case 'RadioOptionBlock':
      return [
        ...tracking,
        {
          id: `${id}-radio-option-action`,
          label: t('Action'),
          icon: <LinkIcon />
        },
        {
          id: `${id}-radio-option-image`,
          label: t('Image Source'),
          icon: <Image3Icon />
        }
      ]
    case 'MultiselectBlock':
      // not an accordion in the current editor: the limit is the panel's
      // only control
      return [
        {
          id: `${id}-multiselect-limit`,
          label: t('Selection Limit'),
          icon: <LineNumbersIcon />
        }
      ]
    case 'SignUpBlock':
      return [
        { id: `${id}-signup-action`, label: t('Action'), icon: <LinkIcon /> },
        {
          id: `${id}-signup-icon`,
          label: t('Button Icon'),
          icon: <InformationCircleContainedIcon />
        }
      ]
    case 'SpacerBlock':
      return [
        {
          id: `${id}-spacer-options`,
          label: t('Spacer Height'),
          icon: <Crop169Icon />
        }
      ]
    case 'TextResponseBlock':
      return [
        {
          id: `${id}-text-field-options`,
          label: t('Response Field'),
          icon: <TextInput1Icon />
        }
      ]
    default:
      // e.g. a multiselect option, which is only edited on the card
      return []
  }
}
