import { useApolloClient, useQuery } from '@apollo/client/react'
import { useEffect, useRef } from 'react'

import { JOURNEY_AI_EDITING } from '../../components/JourneyAiEditing/JourneyAiEditing'

export function useJourneyAiEditingBadgeSync(
  journeyId: string | undefined,
  open: boolean
): void {
  const client = useApolloClient()
  const observedJourneyId = useRef<string | undefined>(undefined)
  const shouldPoll = useRef(false)
  if (open) observedJourneyId.current = journeyId

  const { data } = useQuery(JOURNEY_AI_EDITING, {
    variables: { id: journeyId ?? '' },
    skip: journeyId == null || observedJourneyId.current !== journeyId,
    pollInterval: 3000,
    skipPollAttempt: () => !shouldPoll.current
  })
  shouldPoll.current = !open && data?.journeyAiEditing.status === 'PENDING'
  const savedEnabled = data?.journeyAiEditing.enabled

  useEffect(() => {
    if (savedEnabled == null || journeyId == null) return
    // Keep observing a pending save after the settings control unmounts.
    client.cache.modify({
      id: client.cache.identify({ __typename: 'Journey', id: journeyId }),
      fields: { aiEditingEnabled: () => savedEnabled }
    })
  }, [client, journeyId, savedEnabled])
}
