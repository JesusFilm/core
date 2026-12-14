import { useEffect, useState } from 'react'

/**
 * How far down a bar fixed to the top of the page must be moved to stay at
 * the top of the visible area. When the on-screen keyboard opens, the browser
 * scrolls the layout viewport under position: fixed elements, so the bar
 * would slide off screen. The offset follows the visual viewport on every
 * event, so the bar is always on screen; viewport events can arrive a frame
 * late, so it may trail a moving viewport slightly.
 */
export function useVisualViewportPin(): number {
  const [offsetTop, setOffsetTop] = useState(0)

  useEffect(() => {
    const viewport = window.visualViewport
    if (viewport == null) return

    function handleViewportChange(): void {
      setOffsetTop(Math.max(0, viewport?.offsetTop ?? 0))
    }
    handleViewportChange()

    viewport.addEventListener('resize', handleViewportChange)
    viewport.addEventListener('scroll', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange)
    return () => {
      viewport.removeEventListener('resize', handleViewportChange)
      viewport.removeEventListener('scroll', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange)
    }
  }, [])

  return offsetTop
}
