import { useEffect, useState } from 'react'

import {
  CLASSIC_TOOLBAR_CHROME_TOP_SPACE,
  CLASSIC_TOOLBAR_HEIGHT
} from '../../constants'

// Chrome on iOS calls itself CriOS. Edge and Opera also say Chrome, and are
// left out.
function isChrome(userAgent: string): boolean {
  return /CriOS|Chrome/.test(userAgent) && !/Edg|OPR/.test(userAgent)
}

interface ClassicToolbarHeight {
  /** full height of the top toolbar */
  height: number
  /** extra space above the toolbar's buttons, part of the height */
  topSpace: number
}

/**
 * Height of the top toolbar. Chrome's own bar sits flush against the top of
 * the page, so on Chrome the toolbar is given extra space above its buttons.
 * The browser is only known once mounted, so the first render is the plain
 * height.
 */
export function useClassicToolbarHeight(): ClassicToolbarHeight {
  const [chrome, setChrome] = useState(false)

  useEffect(() => {
    setChrome(isChrome(navigator.userAgent))
  }, [])

  const topSpace = chrome ? CLASSIC_TOOLBAR_CHROME_TOP_SPACE : 0
  return { height: CLASSIC_TOOLBAR_HEIGHT + topSpace, topSpace }
}
