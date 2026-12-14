import { useEffect, useState } from 'react'

// How long the viewport must be still before the bar is put back
export const VIEWPORT_SETTLE_DELAY = 140

interface VisualViewportPin {
  /** distance from the top of the layout viewport to the visible area */
  offsetTop: number
  /** true while the visual viewport is still moving */
  settling: boolean
}

/**
 * Where a bar fixed to the top of the page must sit to stay at the top of the
 * visible area. When the on-screen keyboard opens, iOS scrolls the layout
 * viewport under position: fixed elements, so the bar would slide off screen.
 * Viewport events arrive a frame late, so a bar that follows them flickers:
 * report "settling" while the viewport moves, and only publish the new offset
 * once it has been still for VIEWPORT_SETTLE_DELAY.
 */
export function useVisualViewportPin(): VisualViewportPin {
  const [offsetTop, setOffsetTop] = useState(0)
  const [settling, setSettling] = useState(false)

  useEffect(() => {
    const viewport = window.visualViewport
    if (viewport == null) return

    let timer: ReturnType<typeof setTimeout> | undefined

    function handleViewportChange(): void {
      setSettling(true)
      clearTimeout(timer)
      timer = setTimeout(() => {
        setOffsetTop(Math.max(0, viewport?.offsetTop ?? 0))
        setSettling(false)
      }, VIEWPORT_SETTLE_DELAY)
    }

    viewport.addEventListener('resize', handleViewportChange)
    viewport.addEventListener('scroll', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange)
    return () => {
      clearTimeout(timer)
      viewport.removeEventListener('resize', handleViewportChange)
      viewport.removeEventListener('scroll', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange)
    }
  }, [])

  return { offsetTop, settling }
}
