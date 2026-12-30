import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'

import {
  JourneyTransferFromAnonymous,
  JourneyTransferFromAnonymousVariables
} from '../../../../__generated__/JourneyTransferFromAnonymous'
import { useAuth } from '../../auth'
import {
  clearPendingGuestJourney,
  getPendingGuestJourney
} from '../pendingGuestJourney'

export const JOURNEY_TRANSFER_FROM_ANONYMOUS = gql`
  mutation JourneyTransferFromAnonymous($journeyId: ID!, $guestToken: String) {
    journeyTransferFromAnonymous(
      journeyId: $journeyId
      guestToken: $guestToken
    ) {
      id
    }
  }
`

/**
 * Moves a journey made as a guest to the account the guest has signed in to.
 * Returns true once the journey can be read: straight away when there is
 * nothing to transfer, otherwise when the transfer has finished or failed.
 */
export function useGuestJourneyTransfer(journeyId: string): boolean {
  const { user } = useAuth()
  const [transferJourney] = useMutation<
    JourneyTransferFromAnonymous,
    JourneyTransferFromAnonymousVariables
  >(JOURNEY_TRANSFER_FROM_ANONYMOUS)
  const attemptedJourneyId = useRef<string | null>(null)
  const [readyJourneyId, setReadyJourneyId] = useState<string | null>(null)
  const isSignedIn = user != null && !user.isAnonymous

  useEffect(() => {
    if (attemptedJourneyId.current === journeyId) return

    const pending = getPendingGuestJourney()
    if (!isSignedIn || pending?.journeyId !== journeyId) {
      setReadyJourneyId(journeyId)
      return
    }

    attemptedJourneyId.current = journeyId
    setReadyJourneyId(null)
    void transferJourney({
      variables: { journeyId, guestToken: pending.guestToken }
    })
      .then(() => {
        clearPendingGuestJourney()
      })
      .catch((error) => {
        console.error('[journeyTransfer] client-side transfer failed', error)
      })
      .finally(() => {
        setReadyJourneyId(journeyId)
      })
  }, [journeyId, isSignedIn, transferJourney])

  return readyJourneyId === journeyId
}
