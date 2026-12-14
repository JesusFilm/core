import Box from '@mui/material/Box'
import {
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef
} from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { getPagePoint } from './utils/getPagePoint'
import { isKeyboardOpen } from './utils/isKeyboardOpen'

// movement before a touch counts as a drag rather than a tap
export const SWIPE_START_DISTANCE = 10
// share of the card area's width a drag must cover to change card
export const SWIPE_THRESHOLD_RATIO = 0.2
// a short, fast drag changes card too
export const SWIPE_FLICK_DISTANCE = 30
export const SWIPE_FLICK_DURATION = 250
export const SWIPE_EXIT_DURATION = 160
export const SWIPE_ENTER_DURATION = 220
export const SWIPE_LOOP_FADE_DURATION = 320
export const SWIPE_SNAP_DURATION = 200
// time given to React to draw the next card before it slides in
const SWIPE_ENTER_DELAY = 30

// a gesture that starts on one of these never becomes a swipe: the block drag
// handle, and anything that opts out with data-classic-swipe="off"
const NO_SWIPE_SELECTOR = '[data-testid="DragIcon"], [data-classic-swipe="off"]'

interface Gesture {
  pointerId: number
  startX: number
  startY: number
  startTime: number
  swiping: boolean
}

interface LayerStyle {
  transition: string
  transform: string
  opacity: string
}

interface ClassicSwipeProps {
  children: ReactNode
}

/**
 * Wraps the card so a horizontal drag moves through the cards in step order,
 * looping at both ends. There is one card and one iframe: the card follows
 * the finger, then either snaps back or slides out and the next step slides
 * in (fades in at the loop point).
 *
 * The handlers also receive gestures that start inside the card iframe,
 * because the card is a React portal and its events bubble through the React
 * tree. Taps and vertical drags are left alone.
 */
export function ClassicSwipe({ children }: ClassicSwipeProps): ReactElement {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const animatingRef = useRef(false)
  const suppressClickRef = useRef(false)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const {
    state: { steps, selectedStep, showAnalytics },
    dispatch
  } = useEditor()

  useEffect(() => {
    const timers = timersRef.current
    return () => timers.forEach((timer) => clearTimeout(timer))
  }, [])

  function later(callback: () => void, delay: number): void {
    timersRef.current.push(setTimeout(callback, delay))
  }

  // styles are written straight to the element so the card tracks the finger
  // without re-rendering the editor on every pointer move
  function setLayerStyle(style: LayerStyle | null): void {
    const layer = layerRef.current
    if (layer == null) return
    layer.style.transition = style?.transition ?? ''
    layer.style.transform = style?.transform ?? ''
    layer.style.opacity = style?.opacity ?? ''
  }

  function getWidth(): number {
    const width = wrapperRef.current?.clientWidth ?? 0
    return width > 0 ? width : window.innerWidth
  }

  function finishAnimation(): void {
    setLayerStyle(null)
    animatingRef.current = false
  }

  function snapBack(): void {
    animatingRef.current = true
    setLayerStyle({
      transition: `transform ${SWIPE_SNAP_DURATION}ms ease-out`,
      transform: 'translateX(0px)',
      opacity: '1'
    })
    later(finishAnimation, SWIPE_SNAP_DURATION)
  }

  function changeStep(direction: 1 | -1): void {
    if (steps == null) return
    const width = getWidth()
    const index = Math.max(
      steps.findIndex(({ id }) => id === selectedStep?.id),
      0
    )
    const nextIndex = (index + direction + steps.length) % steps.length
    const looped = nextIndex !== index + direction
    const nextStep = steps[nextIndex]

    animatingRef.current = true
    setLayerStyle({
      transition: `transform ${SWIPE_EXIT_DURATION}ms ease-in, opacity ${SWIPE_EXIT_DURATION}ms ease-in`,
      transform: `translateX(${-direction * width}px)`,
      opacity: '0'
    })

    later(() => {
      dispatch({ type: 'SetSelectedStepAction', selectedStep: nextStep })
      // a newly shown card starts with nothing selected
      dispatch({ type: 'SetSelectedBlockAction', selectedBlock: undefined })
      // the next card waits off screen on the side it comes in from; at the
      // loop point it waits in place and fades in instead
      setLayerStyle({
        transition: 'none',
        transform: looped
          ? 'translateX(0px)'
          : `translateX(${direction * width}px)`,
        opacity: '0'
      })

      const enterDuration = looped
        ? SWIPE_LOOP_FADE_DURATION
        : SWIPE_ENTER_DURATION
      later(() => {
        setLayerStyle({
          transition: `transform ${enterDuration}ms ease-out, opacity ${enterDuration}ms ease-out`,
          transform: 'translateX(0px)',
          opacity: '1'
        })
        later(finishAnimation, enterDuration)
      }, SWIPE_ENTER_DELAY)
    }, SWIPE_EXIT_DURATION)
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    suppressClickRef.current = false
    if (animatingRef.current || gestureRef.current != null) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (showAnalytics === true || steps == null || steps.length === 0) return
    const target = event.target as Partial<Element>
    if (target.closest?.(NO_SWIPE_SELECTOR) != null) return
    if (isKeyboardOpen(event.target)) return

    const { x, y } = getPagePoint(event)
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: x,
      startY: y,
      startTime: Date.now(),
      swiping: false
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    const gesture = gestureRef.current
    if (gesture == null || gesture.pointerId !== event.pointerId) return

    const { x, y } = getPagePoint(event)
    const deltaX = x - gesture.startX
    const deltaY = y - gesture.startY

    if (!gesture.swiping) {
      if (
        Math.abs(deltaX) < SWIPE_START_DISTANCE &&
        Math.abs(deltaY) < SWIPE_START_DISTANCE
      )
        return
      // a mostly vertical drag is the card scrolling, not a swipe
      if (Math.abs(deltaY) >= Math.abs(deltaX)) {
        gestureRef.current = null
        return
      }
      gesture.swiping = true
    }

    setLayerStyle({
      transition: 'none',
      transform: `translateX(${deltaX}px)`,
      opacity: '1'
    })
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>): void {
    const gesture = gestureRef.current
    if (gesture == null || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null
    if (!gesture.swiping) return

    // the click a mouse sends after a drag must not select a block
    suppressClickRef.current = true

    const deltaX = getPagePoint(event).x - gesture.startX
    const distance = Math.abs(deltaX)
    const isFlick =
      distance >= SWIPE_FLICK_DISTANCE &&
      Date.now() - gesture.startTime <= SWIPE_FLICK_DURATION
    const passedThreshold =
      distance >= getWidth() * SWIPE_THRESHOLD_RATIO || isFlick

    if (!passedThreshold || steps == null || steps.length < 2) {
      snapBack()
      return
    }
    // dragging the card left brings in the next step
    changeStep(deltaX < 0 ? 1 : -1)
  }

  function handlePointerCancel(event: PointerEvent<HTMLDivElement>): void {
    const gesture = gestureRef.current
    if (gesture == null || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null
    if (gesture.swiping) snapBack()
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>): void {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    event.stopPropagation()
    event.preventDefault()
  }

  return (
    <Box
      ref={wrapperRef}
      data-testid="ClassicSwipe"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClickCapture={handleClickCapture}
      sx={{
        height: '100%',
        width: '100%',
        overflow: 'hidden',
        // the browser keeps vertical scrolling; horizontal drags come to us
        touchAction: 'pan-y'
      }}
    >
      <Box
        ref={layerRef}
        data-testid="ClassicSwipeLayer"
        sx={{ height: '100%', width: '100%', willChange: 'transform' }}
      >
        {children}
      </Box>
    </Box>
  )
}
