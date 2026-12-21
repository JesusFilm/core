// The drag handle and the quick controls sit this far outside the card's edge
export const CLASSIC_BLOCK_CONTROLS_GAP = 8
// Each quick control (Duplicate, Delete) is a button this size
export const CLASSIC_QUICK_CONTROL_SIZE = 40
// space around the quick controls inside their panel, and between them. The
// drag handle keeps the same space around its arrows.
export const CLASSIC_QUICK_CONTROLS_PADDING = 4
export const CLASSIC_QUICK_CONTROL_GAP = 4
// The drag handle: an upright oval as wide as the quick controls' panel, with
// the same padding around its arrows. Gap plus width stays inside the room
// kept beside the card (CLASSIC_CARD_HORIZONTAL_GUTTER).
export const CLASSIC_DRAG_HANDLE_WIDTH =
  CLASSIC_QUICK_CONTROL_SIZE + CLASSIC_QUICK_CONTROLS_PADDING * 2
export const CLASSIC_DRAG_HANDLE_HEIGHT = 72
// The drop line is drawn this far beyond the first or last block of the card
export const CLASSIC_DROP_LINE_OFFSET = 8
// How far the drop line stops short of each edge of the card, in card pixels
export const CLASSIC_DROP_LINE_INSET = 24
