import {
  CARD_HEIGHT,
  CARD_WIDTH
} from '../../../../Editor/Slider/Content/Canvas/utils/calculateDimensions'
import { calculateClassicScale } from '../../../ClassicCanvas/utils/calculateClassicScale'

interface AreaSize {
  width: number
  height: number
}

export interface ClassicCardRect {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Where the scaled card sits inside the card area it is centred in, so the
 * step counter and the map button can be placed against its edges. Returns
 * undefined until the area has been measured.
 */
export function getClassicCardRect({
  width,
  height
}: AreaSize): ClassicCardRect | undefined {
  const scale = calculateClassicScale({ width, height })
  if (scale <= 0) return undefined

  const cardWidth = CARD_WIDTH * scale
  const cardHeight = CARD_HEIGHT * scale
  const left = (width - cardWidth) / 2
  const top = (height - cardHeight) / 2
  return { left, top, right: left + cardWidth, bottom: top + cardHeight }
}
