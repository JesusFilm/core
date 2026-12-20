// In dark mode the top toolbar takes the colour of the browser's own address
// bar area (Chrome's dark toolbar), so the two read as one surface.
export const CLASSIC_TOOLBAR_DARK_COLOR = '#35363A'
export const CLASSIC_DARK_MODE_QUERY = '@media (prefers-color-scheme: dark)'

// Top toolbar: a little over half the current editor's EDIT_TOOLBAR_HEIGHT (86)
export const CLASSIC_TOOLBAR_HEIGHT = 48
// Space kept below the top toolbar's buttons; none is kept above them
export const CLASSIC_TOOLBAR_BOTTOM_SPACE = 8
// Extra space above the buttons on Chrome only, whose own bar sits flush
// against the top of the page (see useClassicToolbarHeight)
export const CLASSIC_TOOLBAR_CHROME_TOP_SPACE = 8

// Two rows are reserved below the card: the bottom toolbar, the height of
// today's mobile toolbar, and the slightly shorter secondary toolbar a
// property item opens above it.
export const CLASSIC_BOTTOM_TOOLBAR_HEIGHT = 72
export const CLASSIC_SECONDARY_TOOLBAR_HEIGHT = 64
export const CLASSIC_BOTTOM_SPACE =
  CLASSIC_BOTTOM_TOOLBAR_HEIGHT + CLASSIC_SECONDARY_TOOLBAR_HEIGHT

// Breathing room kept around the bezel inside the card area. The card is
// centred, so the vertical gutter is the space both above and below it.
export const CLASSIC_CARD_VERTICAL_GUTTER = 16

// The map button sits beside the card's bottom right corner
export const CLASSIC_MAP_BUTTON_SIZE = 48
// gap between the card's right edge and the button
export const CLASSIC_MAP_BUTTON_GAP = 16
// gap between the button and the edge of the screen
export const CLASSIC_MAP_BUTTON_EDGE_GAP = 8

// While the keyboard is open the card is shown at up to its natural size, in
// a window that scrolls. Space kept around it inside that window.
export const CLASSIC_ZOOM_GUTTER = 16

// The step counter sits left of the card, this far from its left edge
export const CLASSIC_STEP_COUNTER_GAP = 16

// The card is centred, so each side keeps the room the map button needs on the
// right: its gap from the card, the button, and its gap from the screen edge.
export const CLASSIC_CARD_HORIZONTAL_GUTTER =
  CLASSIC_MAP_BUTTON_GAP + CLASSIC_MAP_BUTTON_SIZE + CLASSIC_MAP_BUTTON_EDGE_GAP

/** how long the card takes to grow into, and shrink out of, its zoomed size */
export const CLASSIC_ZOOM_DURATION = 250
