import { act, render } from '@testing-library/react'
import fscreen from 'fscreen'
import router from 'next/router'
import type Player from 'video.js/dist/types/player'

import { TreeBlock, blockHistoryVar, treeBlocksVar } from '../../libs/block'
import { JourneyProvider } from '../../libs/JourneyProvider'
import { journey } from '../../libs/JourneyProvider/JourneyProvider.mock'

import { VideoTrigger } from './VideoTrigger'

const { plausible } = vi.hoisted(() => ({ plausible: vi.fn() }))
vi.mock('next-plausible', () => ({ usePlausible: () => plausible }))
vi.mock('fscreen', () => ({
  default: {
    get fullscreenElement() {
      return undefined
    },
    exitFullscreen: vi.fn()
  }
}))

const start: TreeBlock = {
  id: 'start',
  __typename: 'StepBlock',
  parentBlockId: null,
  parentOrder: 0,
  locked: false,
  nextBlockId: 'target',
  slug: null,
  children: []
}
const target: TreeBlock = { ...start, id: 'target', nextBlockId: null }
const internalAction = {
  __typename: 'NavigateToBlockAction' as const,
  parentBlockId: 'trigger',
  gtmEventName: null,
  blockId: 'target'
}

function createPlayer(fullscreen: 'player' | 'document' | 'none') {
  const listeners = new Map<string, () => void>()
  let finishExit: () => void = () => undefined
  const exit = new Promise<void>((resolve) => {
    finishExit = resolve
  })
  const exitPlayerFullscreen = vi.fn(() => exit)
  const exitDocumentFullscreen = vi.fn(() => exit)
  vi.spyOn(fscreen, 'fullscreenElement', 'get').mockReturnValue(
    fullscreen === 'document' ? document.documentElement : undefined
  )
  vi.mocked(fscreen.exitFullscreen).mockImplementation(exitDocumentFullscreen)
  const currentTime = vi.fn(() => 2.74)
  const pause = vi.fn()
  const player = {
    on: (event: string, handler: () => void) => listeners.set(event, handler),
    off: (event: string) => listeners.delete(event),
    currentTime,
    scrubbing: () => false,
    pause,
    isFullscreen: () => fullscreen === 'player',
    exitFullscreen: exitPlayerFullscreen
  } as unknown as Player
  return {
    player,
    listeners,
    currentTime,
    pause,
    finishExit,
    exitPlayerFullscreen,
    exitDocumentFullscreen
  }
}

describe('video trigger actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    blockHistoryVar([start])
    treeBlocksVar([start, target])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe.each(['preview', 'default'] as const)(
    '%s playback',
    (renderMode) => {
      it.each(['player', 'document'] as const)(
        'exits %s fullscreen before navigating once at the early threshold without ended',
        async (fullscreen) => {
          const replace = vi.spyOn(router, 'replace')
          const {
            player,
            listeners,
            currentTime,
            pause,
            finishExit,
            exitPlayerFullscreen,
            exitDocumentFullscreen
          } = createPlayer(fullscreen)
          render(
            <JourneyProvider
              value={{ journey: { ...journey, website: false }, renderMode }}
            >
              <VideoTrigger
                blockId="trigger"
                triggerStart={3}
                triggerAction={internalAction}
                player={player}
              />
            </JourneyProvider>
          )
          const timeupdate = listeners.get('timeupdate')
          expect(timeupdate).toBeDefined()
          act(() => timeupdate?.())
          expect(pause).not.toHaveBeenCalled()
          currentTime.mockReturnValue(2.75)
          act(() => {
            timeupdate?.()
            timeupdate?.()
          })
          expect(pause).toHaveBeenCalledOnce()
          expect(exitPlayerFullscreen).toHaveBeenCalledTimes(
            fullscreen === 'player' ? 1 : 0
          )
          expect(exitDocumentFullscreen).toHaveBeenCalledTimes(
            fullscreen === 'document' ? 1 : 0
          )
          expect(blockHistoryVar()).toEqual([start])
          expect(replace).not.toHaveBeenCalled()
          expect(plausible).not.toHaveBeenCalled()
          await act(async () => finishExit())
          act(() => timeupdate?.())
          expect(blockHistoryVar()).toEqual([start, target])
          expect(replace).toHaveBeenCalledTimes(
            renderMode === 'preview' ? 1 : 0
          )
          expect(plausible).toHaveBeenCalledTimes(
            renderMode === 'preview' ? 0 : 1
          )
          if (renderMode === 'preview') {
            expect(replace).toHaveBeenCalledWith(
              {
                pathname: router.pathname,
                query: { ...router.query, stepId: 'target' }
              },
              undefined,
              { shallow: true }
            )
          }
        }
      )

      it('navigates once without fullscreen at the early threshold', () => {
        const replace = vi.spyOn(router, 'replace')
        const {
          player,
          listeners,
          currentTime,
          pause,
          exitPlayerFullscreen,
          exitDocumentFullscreen
        } = createPlayer('none')
        render(
          <JourneyProvider
            value={{ journey: { ...journey, website: false }, renderMode }}
          >
            <VideoTrigger
              blockId="trigger"
              triggerStart={3}
              triggerAction={internalAction}
              player={player}
            />
          </JourneyProvider>
        )
        const timeupdate = listeners.get('timeupdate')
        expect(timeupdate).toBeDefined()
        currentTime.mockReturnValue(2.75)
        act(() => {
          timeupdate?.()
          timeupdate?.()
        })
        expect(pause).toHaveBeenCalledOnce()
        expect(blockHistoryVar()).toEqual([start, target])
        expect(replace).toHaveBeenCalledTimes(renderMode === 'preview' ? 1 : 0)
        expect(plausible).toHaveBeenCalledTimes(
          renderMode === 'preview' ? 0 : 1
        )
        expect(exitPlayerFullscreen).not.toHaveBeenCalled()
        expect(exitDocumentFullscreen).not.toHaveBeenCalled()
      })
    }
  )

  it.each(['player', 'document', 'none'] as const)(
    'blocks an external preview action with %s fullscreen without analytics or navigation',
    async (fullscreen) => {
      const replace = vi.spyOn(router, 'replace')
      const push = vi.spyOn(router, 'push')
      const open = vi.spyOn(window, 'open').mockImplementation(() => null)
      const {
        player,
        listeners,
        currentTime,
        pause,
        finishExit,
        exitPlayerFullscreen,
        exitDocumentFullscreen
      } = createPlayer(fullscreen)
      render(
        <JourneyProvider value={{ journey, renderMode: 'preview' }}>
          <VideoTrigger
            blockId="trigger"
            triggerStart={3}
            triggerAction={{
              __typename: 'LinkAction',
              parentBlockId: 'trigger',
              gtmEventName: null,
              url: 'https://example.com',
              customizable: false,
              parentStepId: null
            }}
            player={player}
          />
        </JourneyProvider>
      )
      const timeupdate = listeners.get('timeupdate')
      expect(timeupdate).toBeDefined()
      currentTime.mockReturnValue(2.75)
      act(() => {
        timeupdate?.()
        timeupdate?.()
      })
      await act(async () => finishExit())
      expect(pause).toHaveBeenCalledOnce()
      expect(blockHistoryVar()).toEqual([start])
      expect(replace).not.toHaveBeenCalled()
      expect(push).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
      expect(plausible).not.toHaveBeenCalled()
      expect(exitPlayerFullscreen).not.toHaveBeenCalled()
      expect(exitDocumentFullscreen).not.toHaveBeenCalled()
    }
  )
})
