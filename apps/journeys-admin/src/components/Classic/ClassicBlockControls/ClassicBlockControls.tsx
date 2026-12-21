import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import { useTranslation } from 'next-i18next/pages'
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useRef
} from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'

import { DeleteBlock } from '../../Editor/Slider/Content/Canvas/QuickControls/DeleteBlock'
import { DuplicateBlock } from '../../Editor/Slider/Content/Canvas/QuickControls/DuplicateBlock'
import { useClassicKeyboard } from '../ClassicKeyboardProvider'
import { useClassicSelection } from '../ClassicSelectionProvider'
import { useClassicBlockReorder } from '../libs/useClassicBlockReorder'

import { ClassicCardActions } from './ClassicCardActions'
import { ClassicDragHandleShape } from './ClassicDragHandleShape'
import {
  CLASSIC_DRAG_HANDLE_HEIGHT,
  CLASSIC_DRAG_HANDLE_WIDTH,
  CLASSIC_DROP_LINE_INSET,
  CLASSIC_DROP_LINE_OFFSET,
  CLASSIC_QUICK_CONTROLS_PADDING,
  CLASSIC_QUICK_CONTROL_GAP,
  CLASSIC_QUICK_CONTROL_SIZE
} from './constants'
import { getClassicBlockControlsLayout } from './utils/getClassicBlockControlsLayout'
import { getClassicDropIndex } from './utils/getClassicDropIndex'

interface CardFrame {
  area: HTMLElement
  frame: HTMLIFrameElement
  frameDocument: Document
  /** how much the card is scaled on screen */
  scale: number
}

interface Drag {
  pointerId: number
  startY: number
  scale: number
  /** the dragged block's element inside the card */
  element: HTMLElement
  /** every reorderable block's box before the drag, in card coordinates */
  rects: DOMRect[]
  activeIndex: number
  dropIndex: number
}

function findBlock(
  frameDocument: Document,
  blockId: string
): HTMLElement | null {
  return frameDocument.querySelector<HTMLElement>(
    `[data-testid="SelectableWrapper-${blockId}"]`
  )
}

function place(element: HTMLElement | null, x: number, y: number): void {
  if (element == null) return
  element.style.transform = `translate(${x}px, ${y}px)`
  element.style.visibility = 'visible'
}

function hide(element: HTMLElement | null): void {
  if (element != null) element.style.visibility = 'hidden'
}

interface ClassicBlockControlsProps {
  /** the card area: the controls are placed inside it, around the card */
  areaRef: RefObject<HTMLElement | null>
}

/**
 * The selected block's controls, drawn outside the card: a drag handle left
 * of the card and the quick controls (Duplicate and Delete) stacked right of
 * it, both level with the block. There are no move up and down buttons:
 * dragging the handle reorders the card's blocks.
 *
 * With the card itself selected there is no handle, and the quick controls
 * are Duplicate card and Delete card, level with the card's top edge.
 *
 * They live in the page, not in the card's iframe, and are placed against
 * the block on every frame, so they follow it while the card scrolls, is
 * swiped or changes size. Hidden while the keyboard is open: the zoomed card
 * leaves no room beside it.
 */
export function ClassicBlockControls({
  areaRef
}: ClassicBlockControlsProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const handleRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const {
    state: { selectedStep, selectedBlock, showAnalytics }
  } = useEditor()
  const { selection } = useClassicSelection()
  const { keyboardOpen } = useClassicKeyboard()
  const { blockIds, moveBlock } = useClassicBlockReorder()

  const blockId = selectedBlock?.id
  const blockSelected = selection === 'block' && blockId != null
  const cardSelected = selection === 'card' && selectedStep != null
  const visible =
    (blockSelected || cardSelected) && !keyboardOpen && showAnalytics !== true
  const blockIndex = blockId != null ? blockIds.indexOf(blockId) : -1
  const reorderable = blockSelected && blockIndex >= 0

  function getCardFrame(): CardFrame | null {
    const area = areaRef.current
    const frame = area?.querySelector('iframe')
    const frameDocument = frame?.contentDocument
    if (area == null || frame == null || frameDocument == null) return null

    const scale =
      frame.offsetWidth > 0
        ? frame.getBoundingClientRect().width / frame.offsetWidth
        : 1
    return { area, frame, frameDocument, scale }
  }

  // Styles are written straight to the elements, so the controls track the
  // block without re-rendering the editor on every frame.
  useEffect(() => {
    if (!visible) return

    let animationFrame: number
    function follow(): void {
      animationFrame = requestAnimationFrame(follow)
      const card = getCardFrame()
      // with the card itself selected there is no block to line up with
      const block =
        card != null && blockSelected && blockId != null
          ? findBlock(card.frameDocument, blockId)
          : null
      if (card == null || (blockSelected && block == null)) {
        hide(handleRef.current)
        hide(controlsRef.current)
        return
      }

      const { handle, controls } = getClassicBlockControlsLayout({
        area: card.area.getBoundingClientRect(),
        frame: card.frame.getBoundingClientRect(),
        block: block?.getBoundingClientRect(),
        scale: card.scale,
        controlsHeight: controlsRef.current?.offsetHeight ?? 0
      })
      place(handleRef.current, handle.x, handle.y)
      place(controlsRef.current, controls.x, controls.y)
    }
    follow()

    return () => cancelAnimationFrame(animationFrame)
    // getCardFrame only reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, blockSelected, blockId])

  // a drag cut short (the block is no longer selected) leaves nothing behind
  useEffect(() => endDrag, [blockId, visible])

  function endDrag(): void {
    const drag = dragRef.current
    dragRef.current = null
    hide(lineRef.current)
    if (drag == null) return
    drag.element.style.transform = ''
    drag.element.style.opacity = ''
    drag.element.style.zIndex = ''
    drag.element.style.position = ''
  }

  function showDropLine(drag: Drag, card: CardFrame): void {
    const line = lineRef.current
    if (line == null) return
    if (drag.dropIndex === drag.activeIndex) {
      hide(line)
      return
    }

    // The line sits where the block would land: past the block it would
    // change places with, half way to that block's next neighbour.
    const movingDown = drag.dropIndex > drag.activeIndex
    const target = drag.rects[drag.dropIndex]
    const neighbour = drag.rects[drag.dropIndex + (movingDown ? 1 : -1)]
    const edge = movingDown ? target.bottom : target.top
    const lineY =
      neighbour != null
        ? (edge + (movingDown ? neighbour.top : neighbour.bottom)) / 2
        : edge + (movingDown ? 1 : -1) * CLASSIC_DROP_LINE_OFFSET

    const areaRect = card.area.getBoundingClientRect()
    const frameRect = card.frame.getBoundingClientRect()
    const inset = CLASSIC_DROP_LINE_INSET * card.scale
    line.style.width = `${Math.max(frameRect.width - inset * 2, 0)}px`
    place(
      line,
      frameRect.left - areaRect.left + inset,
      frameRect.top - areaRect.top + lineY * card.scale - 1
    )
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (dragRef.current != null || blockId == null || !reorderable) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const card = getCardFrame()
    if (card == null) return

    const elements = blockIds.map((id) => findBlock(card.frameDocument, id))
    const element = elements[blockIndex]
    if (element == null || elements.some((element) => element == null)) return

    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      scale: card.scale,
      element,
      rects: elements.map((element) =>
        (element as HTMLElement).getBoundingClientRect()
      ),
      activeIndex: blockIndex,
      dropIndex: blockIndex
    }
    // keeps the drag coming here once the finger leaves the handle
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current
    if (drag == null || drag.pointerId !== event.pointerId) return
    const card = getCardFrame()
    if (card == null) return

    // the finger moves in screen pixels, the block in the card's own
    const delta = (event.clientY - drag.startY) / drag.scale
    drag.element.style.position = 'relative'
    drag.element.style.zIndex = '3'
    drag.element.style.opacity = '0.6'
    drag.element.style.transform = `translateY(${delta}px)`

    drag.dropIndex = getClassicDropIndex(
      drag.rects.map(({ top, height }) => top + height / 2),
      drag.activeIndex,
      delta
    )
    showDropLine(drag, card)
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current
    if (drag == null || drag.pointerId !== event.pointerId) return
    endDrag()
    if (blockId != null) moveBlock(blockId, drag.dropIndex - drag.activeIndex)
  }

  function handlePointerCancel(event: PointerEvent<HTMLDivElement>): void {
    if (dragRef.current?.pointerId !== event.pointerId) return
    endDrag()
  }

  // without a pointer, the arrow keys move the block one place
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (blockId == null) return
    if (event.key === 'ArrowUp' && blockIndex > 0) {
      event.preventDefault()
      moveBlock(blockId, -1)
    }
    if (event.key === 'ArrowDown' && blockIndex < blockIds.length - 1) {
      event.preventDefault()
      moveBlock(blockId, 1)
    }
  }

  if (!visible) return <></>

  return (
    <Box
      data-testid="ClassicBlockControls"
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        // only the controls themselves take touches: everywhere else a swipe
        // still reaches the card underneath
        pointerEvents: 'none'
      }}
    >
      <Box
        ref={lineRef}
        data-testid="ClassicDropLine"
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          height: 2,
          borderRadius: '1px',
          backgroundColor: 'primary.main',
          visibility: 'hidden'
        }}
      />
      {reorderable && (
        <Box
          ref={handleRef}
          data-testid="ClassicDragHandle"
          role="button"
          tabIndex={0}
          aria-label={t('Drag to reorder')}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleKeyDown}
          sx={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: CLASSIC_DRAG_HANDLE_WIDTH,
            height: CLASSIC_DRAG_HANDLE_HEIGHT,
            cursor: 'grab',
            pointerEvents: 'auto',
            // the whole gesture is ours: no page scroll, text selection or
            // long press menu starts on the handle
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
            visibility: 'hidden'
          }}
        >
          <ClassicDragHandleShape />
        </Box>
      )}
      <Paper
        ref={controlsRef}
        data-testid="ClassicQuickControls"
        elevation={2}
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          p: `${CLASSIC_QUICK_CONTROLS_PADDING}px`,
          borderRadius: 3,
          pointerEvents: 'auto',
          visibility: 'hidden',
          // the same size for a block's and a card's controls
          '& .MuiIconButton-root': {
            width: CLASSIC_QUICK_CONTROL_SIZE,
            height: CLASSIC_QUICK_CONTROL_SIZE
          }
        }}
      >
        {cardSelected && selectedStep != null ? (
          <ClassicCardActions step={selectedStep} />
        ) : (
          <Stack sx={{ gap: `${CLASSIC_QUICK_CONTROL_GAP}px` }}>
            <DuplicateBlock
              disabled={selectedBlock?.__typename === 'VideoBlock'}
            />
            <DeleteBlock variant="button" />
          </Stack>
        )}
      </Paper>
    </Box>
  )
}
