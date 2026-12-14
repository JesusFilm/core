import {
  type ReactElement,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef
} from 'react'

import { ActiveSlide, useEditor } from '@core/journeys/ui/EditorProvider'

const Context = createContext<(() => void) | undefined>(undefined)

/**
 * Opens the full-screen map. Undefined outside a ClassicCardViewGuard, where
 * nothing closes the map again and the caller can open it directly.
 */
export function useClassicOpenMap(): (() => void) | undefined {
  return useContext(Context)
}

interface ClassicCardViewGuardProps {
  children: ReactNode
}

/**
 * Keeps the classic editor on the card view. The shared editor's card
 * commands (create, duplicate and delete a card, and their undo and redo) all
 * finish by focusing the map, which in classic would open it full screen.
 * Here the map only opens when asked for through useClassicOpenMap: any other
 * move to it is put back before the screen is drawn.
 *
 * It also picks the card shown after the current one is deleted: the one
 * before it in step order, where the shared command picks the one after.
 */
export function ClassicCardViewGuard({
  children
}: ClassicCardViewGuardProps): ReactElement {
  const {
    state: { activeSlide, steps, selectedStep },
    dispatch
  } = useEditor()
  const mapOpen = activeSlide === ActiveSlide.JourneyFlow
  const mapAllowedRef = useRef(mapOpen)
  // the card on show, and the one shown before it
  const shownRef = useRef<{ current?: string; previous?: string }>({})
  const stepIdsRef = useRef<string[]>(undefined)

  useLayoutEffect(() => {
    if (!mapOpen) {
      mapAllowedRef.current = false
      return
    }
    if (mapAllowedRef.current) return
    dispatch({ type: 'SetActiveSlideAction', activeSlide: ActiveSlide.Content })
  }, [mapOpen, dispatch])

  const selectedStepId = selectedStep?.id
  useLayoutEffect(() => {
    if (shownRef.current.current === selectedStepId) return
    shownRef.current = {
      current: selectedStepId,
      previous: shownRef.current.current
    }
  }, [selectedStepId])

  const stepIds = steps?.map(({ id }) => id).join(',')
  useLayoutEffect(() => {
    const before = stepIdsRef.current
    const after = steps?.map(({ id }) => id)
    stepIdsRef.current = after
    if (before == null || steps == null || after == null) return
    // deleting from the map keeps the map's own choice
    if (mapOpen && mapAllowedRef.current) return

    const removed = before.filter((id) => !after.includes(id))
    if (removed.length !== 1 || after.length !== before.length - 1) return
    const [removedId] = removed
    // only when the deleted card is the one that was on show: the shared
    // command has already moved the selection off it by now
    const { current, previous } = shownRef.current
    if (removedId !== current && removedId !== previous) return

    const target = steps[Math.max(before.indexOf(removedId) - 1, 0)]
    if (target == null || target.id === selectedStepId) return
    dispatch({ type: 'SetSelectedStepAction', selectedStep: target })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the list of cards changes
  }, [stepIds])

  const openMap = useCallback(() => {
    mapAllowedRef.current = true
    dispatch({
      type: 'SetActiveSlideAction',
      activeSlide: ActiveSlide.JourneyFlow
    })
  }, [dispatch])

  return <Context.Provider value={openMap}>{children}</Context.Provider>
}
