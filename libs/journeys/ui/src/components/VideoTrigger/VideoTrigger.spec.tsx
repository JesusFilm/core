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
    exitFullscreen: vi.fn(),
    addEventListener: (type: string, handler: EventListener) =>
      document.addEventListener(type, handler),
    removeEventListener: (type: string, handler: EventListener) =>
      document.removeEventListener(type, handler)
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
  let failExit: (reason: Error) => void = () => undefined
  const exit = new Promise<void>((resolve, reject) => {
    finishExit = resolve
    failExit = reject
  })
  const exitPlayerFullscreen = vi.fn(() => exit)
  const exitDocumentFullscreen = vi.fn(() => exit)
  const fullscreenElement = vi
    .spyOn(fscreen, 'fullscreenElement', 'get')
    .mockReturnValue(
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
    finishExit: () => {
      fullscreenElement.mockReturnValue(undefined)
      finishExit()
    },
    fullscreenElement,
    failExit,
    exitPlayerFullscreen,
    exitDocumentFullscreen
  }
}

function previewVideoTrigger(player: Player) {
  return (
    <JourneyProvider value={{ journey, renderMode: 'preview' }}>
      <VideoTrigger
        blockId="trigger"
        triggerStart={3}
        triggerAction={internalAction}
        player={player}
      />
    </JourneyProvider>
  )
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

  it.each(['void', 'resolved promise'])(
    'waits for actual document fullscreen exit when the adapter returns %s',
    async (returnType) => {
      const replace = vi.spyOn(router, 'replace')
      const { player, listeners, currentTime, fullscreenElement } =
        createPlayer('document')
      vi.mocked(fscreen.exitFullscreen).mockImplementation(() =>
        returnType === 'void' ? undefined : Promise.resolve()
      )
      render(
        <JourneyProvider
          value={{
            journey: { ...journey, website: false },
            renderMode: 'preview'
          }}
        >
          <VideoTrigger
            blockId="trigger"
            triggerStart={3}
            triggerAction={internalAction}
            player={player}
          />
        </JourneyProvider>
      )
      currentTime.mockReturnValue(2.75)
      await act(async () => listeners.get('timeupdate')?.())
      expect(blockHistoryVar()).toEqual([start])
      expect(replace).not.toHaveBeenCalled()
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(blockHistoryVar()).toEqual([start])
      fullscreenElement.mockReturnValue(undefined)
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(blockHistoryVar()).toEqual([start, target])
      expect(replace).toHaveBeenCalledOnce()
      expect(plausible).not.toHaveBeenCalled()
    }
  )

  describe.each(['player', 'document'] as const)(
    '%s fullscreen completion',
    (fullscreen) => {
      it.each(['unmount', 'step replacement', 'player replacement'])(
        'ignores a delayed exit after %s',
        async (invalidation) => {
          const replace = vi.spyOn(router, 'replace')
          const { player, listeners, currentTime, finishExit } =
            createPlayer(fullscreen)
          const { unmount, rerender } = render(previewVideoTrigger(player))
          currentTime.mockReturnValue(2.75)
          act(() => listeners.get('timeupdate')?.())
          if (invalidation === 'unmount') unmount()
          if (invalidation === 'step replacement') {
            act(() => {
              blockHistoryVar([target])
            })
          }
          if (invalidation === 'player replacement') {
            rerender(previewVideoTrigger(createPlayer('none').player))
          }
          await act(async () => {
            finishExit()
            document.dispatchEvent(new Event('fullscreenchange'))
          })
          expect(blockHistoryVar()).toEqual(
            invalidation === 'step replacement' ? [target] : [start]
          )
          expect(replace).not.toHaveBeenCalled()
          expect(plausible).not.toHaveBeenCalled()
        }
      )
    }
  )

  it('ignores a document exit event in the same turn as Step replacement', async () => {
    const replace = vi.spyOn(router, 'replace')
    const { player, listeners, currentTime, fullscreenElement } =
      createPlayer('document')
    vi.mocked(fscreen.exitFullscreen).mockReturnValue(undefined)
    render(previewVideoTrigger(player))
    currentTime.mockReturnValue(2.75)
    await act(async () => listeners.get('timeupdate')?.())
    act(() => {
      blockHistoryVar([target])
      fullscreenElement.mockReturnValue(undefined)
      document.dispatchEvent(new Event('fullscreenchange'))
    })
    expect(blockHistoryVar()).toEqual([target])
    expect(replace).not.toHaveBeenCalled()
  })

  it.each(['throw', 'fullscreenerror'])(
    'allows preview to retry document exit after %s',
    async (failure) => {
      const replace = vi.spyOn(router, 'replace')
      const { player, listeners, currentTime, fullscreenElement } =
        createPlayer('document')
      vi.mocked(fscreen.exitFullscreen).mockImplementation(() => {
        if (failure === 'throw') throw new Error('Fullscreen exit denied')
      })
      render(previewVideoTrigger(player))
      currentTime.mockReturnValue(2.75)
      await act(async () => listeners.get('timeupdate')?.())
      act(() => {
        document.dispatchEvent(new Event('fullscreenerror'))
      })
      expect(blockHistoryVar()).toEqual([start])
      expect(replace).not.toHaveBeenCalled()
      fullscreenElement.mockReturnValue(undefined)
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(replace).not.toHaveBeenCalled()
      act(() => listeners.get('timeupdate')?.())
      expect(blockHistoryVar()).toEqual([start, target])
      expect(replace).toHaveBeenCalledOnce()
    }
  )

  it.each(['success', 'rejection'])(
    'keeps the current trigger recoverable across a provider rerender before exit %s',
    async (completion) => {
      const replace = vi.spyOn(router, 'replace')
      const {
        player,
        listeners,
        currentTime,
        finishExit,
        failExit,
        fullscreenElement
      } = createPlayer('document')
      const view = () => (
        <JourneyProvider
          value={{ journey: { ...journey }, renderMode: 'preview' }}
        >
          <VideoTrigger
            blockId="trigger"
            triggerStart={3}
            triggerAction={internalAction}
            player={player}
          />
        </JourneyProvider>
      )
      const { rerender } = render(view())
      currentTime.mockReturnValue(2.75)
      act(() => listeners.get('timeupdate')?.())
      rerender(view())
      if (completion === 'success') {
        await act(async () => finishExit())
      } else {
        await act(async () => failExit(new Error('Fullscreen exit denied')))
        expect(blockHistoryVar()).toEqual([start])
        fullscreenElement.mockReturnValue(undefined)
        act(() => listeners.get('timeupdate')?.())
      }
      expect(blockHistoryVar()).toEqual([start, target])
      expect(replace).toHaveBeenCalledOnce()
    }
  )

  it.each(['player', 'document'] as const)(
    'preserves an ordinary external action when %s fullscreen exit rejects',
    async (fullscreen) => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const { player, listeners, currentTime, failExit } =
        createPlayer(fullscreen)
      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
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
      currentTime.mockReturnValue(2.75)
      act(() => listeners.get('timeupdate')?.())
      await act(async () => failExit(new Error('Fullscreen exit denied')))
      act(() => listeners.get('timeupdate')?.())
      expect(open).toHaveBeenCalledExactlyOnceWith(
        'https://example.com',
        '_blank'
      )
      expect(plausible).toHaveBeenCalledOnce()
      expect(blockHistoryVar()).toEqual([start])
    }
  )

  describe.each(['preview', 'default'] as const)(
    '%s playback',
    (renderMode) => {
      it.each(['player', 'document'] as const)(
        'recovers from rejected %s fullscreen exit',
        async (fullscreen) => {
          const replace = vi.spyOn(router, 'replace')
          const {
            player,
            listeners,
            currentTime,
            pause,
            failExit,
            fullscreenElement,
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
          currentTime.mockReturnValue(2.75)
          act(() => listeners.get('timeupdate')?.())
          await act(async () => failExit(new Error('Fullscreen exit denied')))
          if (renderMode === 'preview') {
            expect(blockHistoryVar()).toEqual([start])
            expect(replace).not.toHaveBeenCalled()
            fullscreenElement.mockReturnValue(undefined)
            exitPlayerFullscreen.mockResolvedValue(undefined)
            exitDocumentFullscreen.mockResolvedValue(undefined)
            await act(async () => listeners.get('timeupdate')?.())
            expect(pause).toHaveBeenCalledTimes(2)
          }
          expect(blockHistoryVar()).toEqual([start, target])
          expect(replace).toHaveBeenCalledTimes(
            renderMode === 'preview' ? 1 : 0
          )
          expect(plausible).toHaveBeenCalledTimes(
            renderMode === 'preview' ? 0 : 1
          )
        }
      )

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
