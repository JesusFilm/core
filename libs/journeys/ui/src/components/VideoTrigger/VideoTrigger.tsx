import fscreen from 'fscreen'
import { useRouter } from 'next/router'
import { usePlausible } from 'next-plausible'
import { ReactElement, useEffect, useRef } from 'react'
import Player from 'video.js/dist/types/player'

import { isIPhone } from '@core/shared/ui/deviceUtils'

import { getNextStepSlug, handleAction } from '../../libs/action'
import { type TreeBlock, blockHistoryVar, useBlocks } from '../../libs/block'
import { useJourney } from '../../libs/JourneyProvider'
import {
  JourneyPlausibleEvents,
  keyify,
  templateKeyify
} from '../../libs/plausibleHelpers'
import { actionToTarget } from '../../libs/plausibleHelpers/plausibleHelpers'

import { VideoTriggerFields } from './__generated__/VideoTriggerFields'

type VideoTriggerProps = (
  | TreeBlock<VideoTriggerFields>
  | Pick<TreeBlock<VideoTriggerFields>, 'triggerAction' | 'triggerStart'>
) & {
  blockId: string
  player?: Player
}

export function VideoTrigger({
  blockId,
  player,
  triggerAction,
  triggerStart
}: VideoTriggerProps): ReactElement {
  const router = useRouter()
  const { journey, renderMode } = useJourney()
  const triggeredRef = useRef(false)
  const activeTriggerRef = useRef<symbol | null>(null)
  const removePendingFullscreenListenersRef = useRef<(() => void) | null>(null)
  const { blockHistory } = useBlocks()
  const activeBlock = blockHistory[blockHistory.length - 1] as
    | TreeBlock
    | undefined
  const plausible = usePlausible<JourneyPlausibleEvents>()

  useEffect(() => {
    triggeredRef.current = false
  }, [player])

  useEffect(() => {
    activeTriggerRef.current = Symbol()
    return () => {
      activeTriggerRef.current = null
      removePendingFullscreenListenersRef.current?.()
      removePendingFullscreenListenersRef.current = null
    }
  }, [player, blockId, activeBlock?.id])

  useEffect(() => {
    if (player == null || activeBlock?.id == null) return
    const activeTrigger = activeTriggerRef.current
    let removeFullscreenListeners: (() => void) | undefined
    const isCurrentTrigger = (): boolean =>
      activeTrigger != null &&
      activeTriggerRef.current === activeTrigger &&
      blockHistoryVar().at(-1)?.id === activeBlock.id
    const handleTimeUpdate = (): void => {
      if (
        !isCurrentTrigger() ||
        !((player.currentTime() ?? 0) >= triggerStart - 0.25) ||
        (player.scrubbing() ?? false) ||
        triggeredRef.current
      )
        return
      triggeredRef.current = true
      player.pause()

      const input: {
        props: JourneyPlausibleEvents['VideoTrigger']
        u: string
      } = {
        u: `${window.location.origin}/${journey?.id ?? ''}/${activeBlock.id}`,
        props: {
          blockId,
          key: keyify({
            stepId: blockId,
            event: 'videoTrigger',
            blockId,
            target: triggerAction,
            journeyId: journey?.id
          }),
          simpleKey: keyify({
            stepId: blockId,
            event: 'videoTrigger',
            blockId,
            journeyId: journey?.id
          }),
          templateKey: templateKeyify({
            event: 'videoTrigger',
            target: actionToTarget(triggerAction),
            journeyId: journey?.id
          })
        }
      }

      const nextStepSlug = getNextStepSlug(journey, triggerAction)
      if (
        renderMode === 'preview' &&
        triggerAction.__typename !== 'NavigateToBlockAction'
      ) {
        return
      }
      const handleTriggerAction = (): void => {
        if (!isCurrentTrigger()) return
        handleAction(router, triggerAction, nextStepSlug, renderMode)
        if (renderMode !== 'preview') plausible('videoTrigger', input)
      }

      if (renderMode === 'embed' && !isIPhone()) {
        handleTriggerAction()
        return
      }
      let completed = false
      const handleExitComplete = (): void => {
        if (completed) return
        completed = true
        removeFullscreenListeners?.()
        handleTriggerAction()
      }
      const handleExitFailure = (): void => {
        if (completed) return
        completed = true
        removeFullscreenListeners?.()
        if (!isCurrentTrigger()) return
        if (renderMode === 'preview') {
          triggeredRef.current = false
          return
        }
        handleTriggerAction()
      }
      try {
        if (player.isFullscreen() ?? false) {
          void player
            .exitFullscreen()
            .then(handleExitComplete, handleExitFailure)
        } else if (fscreen.fullscreenElement != null) {
          const handleFullscreenChange = (): void => {
            if (fscreen.fullscreenElement != null) return
            handleExitComplete()
          }
          if (renderMode === 'preview') {
            removeFullscreenListeners = () => {
              fscreen.removeEventListener(
                'fullscreenchange',
                handleFullscreenChange
              )
              fscreen.removeEventListener('fullscreenerror', handleExitFailure)
            }
            removePendingFullscreenListenersRef.current =
              removeFullscreenListeners
            fscreen.addEventListener('fullscreenchange', handleFullscreenChange)
            fscreen.addEventListener('fullscreenerror', handleExitFailure)
          }
          void Promise.resolve(fscreen.exitFullscreen()).then(
            renderMode === 'preview'
              ? handleFullscreenChange
              : handleExitComplete,
            handleExitFailure
          )
        } else {
          handleExitComplete()
        }
      } catch {
        handleExitFailure()
      }
    }
    player.on('timeupdate', handleTimeUpdate)
    return () => player.off('timeupdate', handleTimeUpdate)
  }, [
    player,
    triggerStart,
    router,
    triggerAction,
    renderMode,
    blockId,
    plausible,
    journey,
    activeBlock?.id
  ])

  return <></>
}
