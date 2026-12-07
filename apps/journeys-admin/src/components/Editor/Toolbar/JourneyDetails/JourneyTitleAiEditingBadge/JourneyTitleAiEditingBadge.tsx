import { ReactElement } from 'react'

import { useAdminJourneyAiEditingQuery } from '../../../../../libs/useAdminJourneyAiEditingQuery'
import { JourneyAiEditingBadge } from '../../../../JourneyAiEditingBadge'

interface JourneyTitleAiEditingBadgeProps {
  journeyId: string
}

export function JourneyTitleAiEditingBadge({
  journeyId
}: JourneyTitleAiEditingBadgeProps): ReactElement {
  const { data } = useAdminJourneyAiEditingQuery(journeyId)
  return (
    <>
      {data?.adminJourney.aiEditingEnabled === true && (
        <JourneyAiEditingBadge />
      )}
    </>
  )
}
