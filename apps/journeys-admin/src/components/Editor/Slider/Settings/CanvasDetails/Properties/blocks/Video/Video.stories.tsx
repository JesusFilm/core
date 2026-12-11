import { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ComponentPropsWithoutRef } from 'react'
import { fn } from 'storybook/test'

import type { TreeBlock } from '@core/journeys/ui/block'
import { EditorProvider } from '@core/journeys/ui/EditorProvider'
import { journeysAdminConfig } from '@core/shared/ui/storybook'

import { BlockFields_VideoBlock as VideoBlock } from '../../../../../../../../../__generated__/BlockFields'
import { VideoBlockSource } from '../../../../../../../../../__generated__/globalTypes'
import { Drawer } from '../../../../Drawer'

import { Video } from './Video'

const VideoDemo: Meta<typeof Video> = {
  ...journeysAdminConfig,
  component: Video,
  title:
    'Journeys-Admin/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Video'
}

const onClose = fn()

const Template: StoryObj<ComponentPropsWithoutRef<typeof Video>> = {
  render: ({ ...args }) => {
    return (
      <EditorProvider initialState={{ selectedBlock: { ...args } }}>
        <Drawer title="Video Properties" onClose={onClose}>
          <Video {...args} />
        </Drawer>
      </EditorProvider>
    )
  }
}

const defaultVideo: TreeBlock<VideoBlock> = {
  id: 'video1.id',
  __typename: 'VideoBlock',
  parentBlockId: 'card1.id',
  parentOrder: 0,
  startAt: 0,
  endAt: null,
  muted: true,
  autoplay: true,
  fullsize: true,
  action: null,
  videoId: null,
  videoVariantLanguageId: null,
  source: VideoBlockSource.internal,
  title: null,
  description: null,
  duration: null,
  image: null,
  subtitleLanguage: null,
  showGeneratedSubtitles: null,
  mediaVideo: null,
  posterBlockId: null,
  objectFit: null,
  eventLabel: null,
  endEventLabel: null,
  customizable: null,
  notes: null,
  children: []
}

export const Default = {
  ...Template,
  args: {
    ...defaultVideo
  }
}

export const Filled = {
  ...Template,
  args: {
    ...defaultVideo,
    videoId: '2_0-FallingPlates',
    videoVariantLanguageId: '529',
    video: {
      __typename: 'Video',
      id: '2_0-FallingPlates',
      title: [
        {
          __typename: 'VideoTitle',
          value: 'FallingPlates'
        }
      ],
      image:
        'https://imagedelivery.net/testAccount/cinematics/2_0-FallingPlates.mobileCinematicHigh.jpg',
      variant: {
        __typename: 'VideoVariant',
        id: '2_0-FallingPlates-529',
        hls: 'https://arc.gt/hls/2_0-FallingPlates/529',
        language: {
          __typename: 'Language',
          id: '529',
          name: [
            { __typename: 'LanguageName', value: 'English', primary: true }
          ]
        }
      }
    }
  }
}

export default VideoDemo
