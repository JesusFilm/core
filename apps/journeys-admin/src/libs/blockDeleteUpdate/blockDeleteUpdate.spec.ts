import { InMemoryCache } from '@apollo/client'

import type { TreeBlock } from '@core/journeys/ui/block'
import { JourneyFields as Journey } from '@core/journeys/ui/JourneyProvider/__generated__/JourneyFields'

import {
  GetJourney_journey_blocks_ImageBlock as ImageBlock,
  GetJourney_journey_blocks_VideoBlock as VideoBlock
} from '../../../__generated__/GetJourney'
import {
  JourneyStatus,
  ThemeMode,
  ThemeName,
  VideoBlockSource
} from '../../../__generated__/globalTypes'

import { blockDeleteUpdate } from './blockDeleteUpdate'

const video: TreeBlock<VideoBlock> = {
  id: 'videoId',
  __typename: 'VideoBlock',
  parentBlockId: 'cardId',
  parentOrder: 0,
  startAt: 0,
  endAt: null,
  muted: true,
  autoplay: true,
  fullsize: true,
  action: null,
  videoId: '2_0-FallingPlates',
  videoVariantLanguageId: '529',
  source: VideoBlockSource.internal,
  title: null,
  description: null,
  duration: null,
  image: null,
  objectFit: null,
  subtitleLanguage: null,
  showGeneratedSubtitles: null,
  eventLabel: null,
  endEventLabel: null,
  customizable: null,
  mediaVideo: {
    __typename: 'Video',
    id: '2_0-FallingPlates',
    title: [
      {
        __typename: 'VideoTitle',
        value: 'FallingPlates'
      }
    ],
    images: [
      {
        __typename: 'CloudflareImage',
        mobileCinematicHigh:
          'https://imagedelivery.net/tMY86qEHFACTO8_0kAeRFA/2_0-FallingPlates.mobileCinematicHigh.jpg/f=jpg,w=1280,h=600,q=95'
      }
    ],
    variant: {
      __typename: 'VideoVariant',
      id: '2_0-FallingPlates-529',
      hls: 'https://arc.gt/hls/2_0-FallingPlates/529',
      language: {
        __typename: 'Language',
        id: '529',
        name: [{ __typename: 'LanguageName', value: 'English', primary: true }]
      }
    }
  },
  posterBlockId: null,
  notes: null,
  children: []
}

const image: TreeBlock<ImageBlock> = {
  id: 'imageId',
  __typename: 'ImageBlock',
  parentBlockId: 'card1.id',
  parentOrder: 1,
  src: 'image.src',
  alt: 'image.alt',
  blurhash: '',
  width: 10,
  height: 10,
  children: [],
  scale: null,
  focalLeft: 50,
  focalTop: 50,
  customizable: null
}

const journey: Journey = {
  __typename: 'Journey',
  id: 'journeyId',
  themeName: ThemeName.base,
  themeMode: ThemeMode.light,
  featuredAt: null,
  strategySlug: null,
  title: 'my journey',
  slug: 'my-journey',
  language: {
    __typename: 'Language',
    id: '529',
    bcp47: 'en',
    iso3: 'eng',
    name: [
      {
        __typename: 'LanguageName',
        value: 'English',
        primary: true
      }
    ]
  },
  description: 'my cool journey',
  status: JourneyStatus.draft,
  createdAt: '2021-11-19T12:34:56.647Z',
  updatedAt: '2021-11-19T12:34:56.647Z',
  publishedAt: null,
  blocks: [],
  primaryImageBlock: null,
  creatorDescription: null,
  creatorImageBlock: null,
  template: null,
  userJourneys: [],
  seoTitle: null,
  seoDescription: null,
  chatButtons: [],
  host: null,
  team: null,
  tags: [],
  website: null,
  showShareButton: null,
  showLikeButton: null,
  showDislikeButton: null,
  displayTitle: null,
  logoImageBlock: null,
  menuButtonIcon: null,
  menuStepBlock: null,
  journeyTheme: null,
  journeyCustomizationDescription: null,
  journeyCustomizationFields: [],
  fromTemplateId: null,
  socialNodeX: null,
  socialNodeY: null,
  customizable: null,
  showAssistant: null
}

const response = [{ ...image, parentOrder: 0 }]

describe('blockDeleteUpdate', () => {
  it('should perform block delete logic', () => {
    const cache = new InMemoryCache()
    cache.restore({
      'Journey:journeyId': {
        blocks: [
          { __ref: 'CardBlock:cardId' },
          { __ref: 'VideoBlock:videoId' },
          { __ref: 'ImageBlock:imageId' }
        ],
        id: journey.id,
        __typename: 'Journey'
      },
      'CardBlock:cardId': {
        __typename: 'CardBlock',
        id: 'cardId',
        parentBlockId: 'step1.id',
        parentOrder: 0,
        children: [],
        showAssistant: null,
        expandChatByDefault: null
      },
      'VideoBlock:videoId': { ...video },
      'ImageBlock:imageId': { ...image }
    })
    blockDeleteUpdate(cache, journey.id, video, response)
    const extractedCache = cache.extract()
    expect(extractedCache['Journey:journeyId']?.blocks).toEqual([
      { __ref: 'CardBlock:cardId' },
      { __ref: 'ImageBlock:imageId' }
    ])
    expect(extractedCache['VideoBlock:videoId']).toBeUndefined()
    expect(extractedCache['ImageBlock:imageId']?.parentOrder).toBe(0)
  })

  it('should handle deletion of StepBlocks', () => {
    const step1 = {
      __typename: 'StepBlock' as const,
      id: 'step1.id',
      locked: false,
      nextBlockId: null,
      parentBlockId: null,
      parentOrder: 0,
      children: []
    }

    const step2 = {
      __typename: 'StepBlock' as const,
      id: 'step2.id',
      locked: false,
      nextBlockId: null,
      parentBlockId: null,
      parentOrder: 1,
      children: []
    }

    const response = [step2]

    const cache = new InMemoryCache()
    cache.restore({
      'Journey:journeyId': {
        blocks: [
          { __ref: 'StepBlock:step1.id' },
          { __ref: 'StepBlock:step2.id' }
        ],
        id: journey.id,
        __typename: 'Journey'
      },
      'StepBlock:step1.id': {
        __typename: 'StepBlock',
        id: 'step1.id',
        locked: false,
        nextBlockId: null,
        parentBlockId: null,
        parentOrder: 0,
        children: []
      },
      'StepBlock:step2.id': {
        __typename: 'StepBlock',
        id: 'step2.id',
        locked: false,
        nextBlockId: null,
        parentBlockId: null,
        parentOrder: 1,
        children: []
      }
    })
    blockDeleteUpdate(cache, journey.id, step1, response)
    const extractedCache = cache.extract()
    expect(extractedCache['Journey:journeyId']?.blocks).toEqual([
      { __ref: 'StepBlock:step2.id' }
    ])
  })
})
