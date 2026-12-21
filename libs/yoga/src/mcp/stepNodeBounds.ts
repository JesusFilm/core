// Shared with Admin's rendered Step node. MCP placement measures edge gaps
// from these bounds rather than scaling existing graph coordinates.
export const STEP_NODE_WIDTH = 216
export const STEP_NODE_CARD_WIDTH = 200
export const STEP_NODE_CARD_HEIGHT = 76
export const STEP_NODE_WIDTH_GAP = 200
export const STEP_NODE_HEIGHT_GAP = 50
export const STEP_NODE_OFFSET = -8
export const ACTION_BUTTON_HEIGHT = 27
export const STEP_NODE_HEIGHT =
  STEP_NODE_CARD_HEIGHT + 12 + 4 + ACTION_BUTTON_HEIGHT
export const CONNECTED_STEP_GAP = 41
export const LINK_NODE_WIDTH = 216
export const LINK_NODE_HEIGHT = 45
export const LINK_NODE_WIDTH_GAP_LEFT = 300
export const LINK_NODE_WIDTH_GAP_RIGHT = 200
export const LINK_NODE_HEIGHT_GAP = 45

export function actionNodePosition(
  blockIndex: number,
  actionIndex: number
): { x: number; y: number } {
  return {
    x: LINK_NODE_WIDTH_GAP_LEFT,
    y:
      STEP_NODE_CARD_HEIGHT +
      ACTION_BUTTON_HEIGHT * (blockIndex + 1) +
      LINK_NODE_HEIGHT_GAP * actionIndex
  }
}
