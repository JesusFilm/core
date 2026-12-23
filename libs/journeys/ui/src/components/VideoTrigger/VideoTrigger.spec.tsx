import { act, cleanup, render } from '@testing-library/react'
import videojs from 'video.js'

import { TreeBlock, blockHistoryVar, treeBlocksVar } from '../../libs/block'
import { BlockFields_StepBlock as StepBlock } from '../../libs/block/__generated__/BlockFields'

import { VideoTrigger } from './VideoTrigger'

describe('VideoTrigger excerpt end', () => {
  afterEach(() => {
    cleanup()
    blockHistoryVar([])
    treeBlocksVar([])
  })

  it.each([
    { event: 'timeupdate', position: 23 },
    { event: 'ended', position: 22.99 }
  ])(
    'advances at the corrected end on $event without the legacy early threshold',
    ({ event, position }) => {
      const firstStep = {
        __typename: 'StepBlock',
        id: 'first',
        children: []
      } as unknown as TreeBlock<StepBlock>
      const nextStep = {
        __typename: 'StepBlock',
        id: 'next',
        children: []
      } as unknown as TreeBlock<StepBlock>
      treeBlocksVar([firstStep, nextStep])
      blockHistoryVar([firstStep])
      const video = document.createElement('video')
      document.body.append(video)
      const player = videojs(video)
      render(
        <VideoTrigger
          blockId="video"
          player={player}
          triggerStart={23}
          tolerance={0}
          triggerAction={{
            __typename: 'NavigateToBlockAction',
            parentBlockId: 'video',
            blockId: 'next',
            gtmEventName: null
          }}
        />
      )

      act(() => {
        player.currentTime(22.75)
        player.trigger('timeupdate')
      })
      expect(blockHistoryVar().at(-1)?.id).toBe('first')
      act(() => {
        player.currentTime(position)
        player.trigger(event)
      })
      expect(blockHistoryVar().at(-1)?.id).toBe('next')
      expect(player.paused()).toBe(true)
    }
  )
})
