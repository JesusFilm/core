import {
  CARD_HEIGHT,
  CARD_WIDTH
} from '../../../../Editor/Slider/Content/Canvas/utils/calculateDimensions'
import {
  CLASSIC_CARD_HORIZONTAL_GUTTER,
  CLASSIC_CARD_VERTICAL_GUTTER
} from '../../../constants'

interface AvailableSpace {
  width: number
  height: number
}

/**
 * Scale for the bezelled card so it fits the area between the top toolbar and
 * the space reserved for the bottom toolbars, never above its natural size.
 */
export function calculateClassicScale({
  width,
  height
}: AvailableSpace): number {
  const heightScale = (height - CLASSIC_CARD_VERTICAL_GUTTER * 2) / CARD_HEIGHT
  const widthScale = (width - CLASSIC_CARD_HORIZONTAL_GUTTER * 2) / CARD_WIDTH
  return Math.max(Math.min(heightScale, widthScale, 1), 0)
}
