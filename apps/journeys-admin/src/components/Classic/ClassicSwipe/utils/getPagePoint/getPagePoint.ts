interface PointerLike {
  clientX: number
  clientY: number
  target: EventTarget | null
}

export interface PagePoint {
  x: number
  y: number
}

/**
 * Where a pointer is in the top page's viewport. Events that start inside the
 * card iframe report coordinates relative to the iframe, which is scaled and
 * moves with the finger during a swipe, so they are mapped back through the
 * iframe's on-screen box.
 */
export function getPagePoint({
  clientX,
  clientY,
  target
}: PointerLike): PagePoint {
  const frame = (target as Partial<Node> | null)?.ownerDocument?.defaultView
    ?.frameElement as HTMLElement | null | undefined
  if (frame == null) return { x: clientX, y: clientY }

  const rect = frame.getBoundingClientRect()
  const scaleX = frame.offsetWidth > 0 ? rect.width / frame.offsetWidth : 1
  const scaleY = frame.offsetHeight > 0 ? rect.height / frame.offsetHeight : 1
  return {
    x: rect.left + clientX * scaleX,
    y: rect.top + clientY * scaleY
  }
}
