// Top toolbar: a little over half the current editor's EDIT_TOOLBAR_HEIGHT (86)
export const CLASSIC_TOOLBAR_HEIGHT = 48
// Space kept below the top toolbar's buttons; none is kept above them
export const CLASSIC_TOOLBAR_BOTTOM_SPACE = 8

// Each bottom toolbar row is the height of today's mobile toolbar. Two rows are
// reserved below the card: the bottom toolbar and the secondary toolbar a
// property item opens.
export const CLASSIC_BOTTOM_TOOLBAR_HEIGHT = 72
export const CLASSIC_BOTTOM_TOOLBAR_ROWS = 2
export const CLASSIC_BOTTOM_SPACE =
  CLASSIC_BOTTOM_TOOLBAR_HEIGHT * CLASSIC_BOTTOM_TOOLBAR_ROWS

// Breathing room kept around the bezel inside the card area. The card is
// centred, so the vertical gutter is the space both above it (where the step
// counter sits) and below it.
export const CLASSIC_CARD_VERTICAL_GUTTER = 32

// The map button sits beside the card's bottom right corner
export const CLASSIC_MAP_BUTTON_SIZE = 48
// gap between the card's right edge and the button
export const CLASSIC_MAP_BUTTON_GAP = 16
// gap between the button and the edge of the screen
export const CLASSIC_MAP_BUTTON_EDGE_GAP = 16

// The card is centred, so each side keeps the room the map button needs on the
// right: its gap from the card, the button, and its gap from the screen edge.
export const CLASSIC_CARD_HORIZONTAL_GUTTER =
  CLASSIC_MAP_BUTTON_GAP + CLASSIC_MAP_BUTTON_SIZE + CLASSIC_MAP_BUTTON_EDGE_GAP
