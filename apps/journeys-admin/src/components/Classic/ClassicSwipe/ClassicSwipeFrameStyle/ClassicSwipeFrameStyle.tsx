import { type ReactElement, useEffect } from 'react'

interface ClassicSwipeFrameStyleProps {
  document: Document
}

/**
 * Rendered inside the card iframe. Limits the browser's own touch gestures in
 * the card to vertical scrolling, so a horizontal drag reaches ClassicSwipe
 * as pointer events instead of being taken (and cancelled) as a browser pan.
 *
 * It has to cover every element, not just the root: a scrolling container
 * such as the card's content resets the touch-action it inherits, so a rule
 * on the root alone stops applying inside it.
 */
export function ClassicSwipeFrameStyle({
  document
}: ClassicSwipeFrameStyleProps): ReactElement {
  useEffect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-classic-swipe', 'frame-style')
    style.textContent = 'html, body, body * { touch-action: pan-y; }'
    document.head.appendChild(style)
    return () => style.remove()
  }, [document])

  return <></>
}
