import { createContext, useContext, useEffect, useRef } from 'react'

import { useCommand } from '@core/journeys/ui/CommandProvider'

import type { JourneyUpdateNotice } from '../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'

export const JourneyUpdateContext = createContext<
  JourneyUpdateNotice | undefined
>(undefined)
export const useJourneyUpdate = (): JourneyUpdateNotice | undefined =>
  useContext(JourneyUpdateContext)

export function AppliedJourneyUpdate(): null {
  const update = useJourneyUpdate()
  const { dispatch } = useCommand()
  const cleared = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!update || update.revision === cleared.current) return
    cleared.current = update.revision
    dispatch({ type: 'ClearCommandsAction' })
  }, [update, dispatch])
  return null
}
