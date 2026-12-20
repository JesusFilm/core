import {
  CLASSIC_BLOCK_CONTROLS_GAP,
  CLASSIC_BLOCK_CONTROLS_SIZE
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
  /** the selected block, in the iframe's own unscaled coordinates */
  block: Box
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
 * above or below the card area. They are placed against the card wherever it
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
  const blockMiddle =
    frame.top - area.top + (block.top + block.height / 2) * scale

  return {
    handle: {
      x: cardLeft - CLASSIC_BLOCK_CONTROLS_GAP - CLASSIC_BLOCK_CONTROLS_SIZE,
      y: clamp(
        blockMiddle - CLASSIC_BLOCK_CONTROLS_SIZE / 2,
        0,
        Math.max(area.height - CLASSIC_BLOCK_CONTROLS_SIZE, 0)
      )
    },
    controls: {
      x: cardRight + CLASSIC_BLOCK_CONTROLS_GAP,
      y: clamp(
        blockMiddle - controlsHeight / 2,
        0,
        Math.max(area.height - controlsHeight, 0)
      )
    }
  }
}
