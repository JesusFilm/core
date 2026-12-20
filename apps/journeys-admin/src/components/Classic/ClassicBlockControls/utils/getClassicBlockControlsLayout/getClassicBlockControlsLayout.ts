import {
  CLASSIC_BLOCK_CONTROLS_GAP,
  CLASSIC_DRAG_HANDLE_HEIGHT,
  CLASSIC_DRAG_HANDLE_WIDTH
} from '../../constants'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

interface LayoutInput {
  /** the card area, on screen */
  area: Box
  /** the card's iframe, on screen (so already scaled and moved) */
  frame: Box
  /**
   * the selected block, in the iframe's own unscaled coordinates; left out
   * when the card itself is selected
   */
  block?: Box
  /** how much the iframe is scaled on screen */
  scale: number
  /** height of the stack of quick controls */
  controlsHeight: number
}

export interface ClassicBlockControlsLayout {
  /** top left corner of the drag handle, inside the card area */
  handle: Point
  /** top left corner of the quick controls, inside the card area */
  controls: Point
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

/**
 * Where the drag handle and the quick controls go: just outside the card's
 * left and right edges, centred on the selected block's middle, and never
 * above or below the card area. With the card itself selected, the quick
 * controls line up with the card's top edge. They are placed against the card wherever it
 * is, so they follow it while it scrolls or is swiped.
 */
export function getClassicBlockControlsLayout({
  area,
  frame,
  block,
  scale,
  controlsHeight
}: LayoutInput): ClassicBlockControlsLayout {
  const cardLeft = frame.left - area.left
  const cardRight = cardLeft + frame.width
  const cardTop = frame.top - area.top
  // with no block, a middle that puts the top of each at the card's top
  const handleMiddle =
    block != null
      ? cardTop + (block.top + block.height / 2) * scale
      : cardTop + CLASSIC_DRAG_HANDLE_HEIGHT / 2
  const controlsMiddle =
    block != null ? handleMiddle : cardTop + controlsHeight / 2

  return {
    handle: {
      x: cardLeft - CLASSIC_BLOCK_CONTROLS_GAP - CLASSIC_DRAG_HANDLE_WIDTH,
      y: clamp(
        handleMiddle - CLASSIC_DRAG_HANDLE_HEIGHT / 2,
        0,
        Math.max(area.height - CLASSIC_DRAG_HANDLE_HEIGHT, 0)
      )
    },
    controls: {
      x: cardRight + CLASSIC_BLOCK_CONTROLS_GAP,
      y: clamp(
        controlsMiddle - controlsHeight / 2,
        0,
        Math.max(area.height - controlsHeight, 0)
      )
    }
  }
}
