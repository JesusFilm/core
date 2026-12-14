import { useEffect, useState } from 'react'

interface VisualViewportPin {
  /** distance from the top of the layout viewport to the visible area */
  offsetTop: number
  /** height of the visible area; 0 until it has been measured */
  height: number
}

/**
 * Where the visible area is. When the on-screen keyboard opens the browser
 * keeps the page its full height and shows only part of it, which it may
 * also pan down the page: the visible area is then shorter than the page and
 * no longer starts at its top. Followed on every viewport event.
 */
export function useVisualViewportPin(): VisualViewportPin {
  const [pin, setPin] = useState<VisualViewportPin>({ offsetTop: 0, height: 0 })

  useEffect(() => {
    const viewport = window.visualViewport
    if (viewport == null) return

    function handleViewportChange(): void {
      const offsetTop = Math.max(0, viewport?.offsetTop ?? 0)
      const height = viewport?.height ?? 0
      setPin((previous) =>
        previous.offsetTop === offsetTop && previous.height === height
          ? previous
          : { offsetTop, height }
      )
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

  return pin
}
