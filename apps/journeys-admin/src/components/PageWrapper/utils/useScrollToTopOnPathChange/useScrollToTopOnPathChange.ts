import { useRouter } from 'next/router'
import { RefObject, useEffect } from 'react'

/**
 * PageWrapper scrolls inside its own containers, not the window, so Next.js's
 * scroll reset on navigation never reaches them. Moving between two pages of
 * the same route (e.g. one template to a related template) reuses the mounted
 * containers and would keep the old scroll position. Reset them whenever the
 * path changes. Query-only changes (shallow filter updates) keep their place.
 */
export function useScrollToTopOnPathChange(
  scrollContainerRefs: Array<RefObject<HTMLElement | null>>
): void {
  const router = useRouter()
  const path = router?.asPath.split(/[?#]/)[0]

  useEffect(() => {
    scrollContainerRefs.forEach((ref) => {
      if (ref.current == null) return
      ref.current.scrollTop = 0
    })
    // Refs are stable; only a path change should reset the scroll position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])
}
