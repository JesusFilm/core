import { CombinedGraphQLErrors, gql } from '@apollo/client'
import { useApolloClient, useQuery } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'

import { JOURNEY_FIELDS } from '@core/journeys/ui/JourneyProvider/journeyFields'

import {
  GetAdminJourney,
  GetAdminJourneyVariables
} from '../../../__generated__/GetAdminJourney'
import {
  GetStepBlocksWithPosition,
  GetStepBlocksWithPositionVariables
} from '../../../__generated__/GetStepBlocksWithPosition'
import { getMutationActivity } from '../apolloClient'

export const GET_ADMIN_JOURNEY = gql`
  ${JOURNEY_FIELDS}
  query GetAdminJourney($id: ID!) {
    journey: adminJourney(id: $id, idType: databaseId) {
      ...JourneyFields
    }
  }
`

export const GET_STEP_BLOCKS_WITH_POSITION = gql`
  query GetStepBlocksWithPosition($journeyIds: [ID!]) {
    blocks(where: { journeyIds: $journeyIds, typenames: ["StepBlock"] }) {
      ... on StepBlock {
        id
        x
        y
      }
    }
  }
`

export function useAdminJourneyQuery(id: string) {
  const client = useApolloClient()
  const query = useQuery<GetAdminJourney, GetAdminJourneyVariables>(
    GET_ADMIN_JOURNEY,
    { variables: { id }, skip: id == null }
  )
  const [accessDeniedId, setAccessDeniedId] = useState<string>()
  const currentId = useRef<string | undefined>(id)
  currentId.current = id
  useEffect(() => {
    currentId.current = id
    return () => {
      currentId.current = undefined
    }
  }, [id])

  async function refresh(): Promise<void> {
    const activity = getMutationActivity()
    if (activity.pending > 0 || query.loading) throw new Error('pending edits')
    // An older cache-writing read must finish before staging a replacement.
    const pendingRead = Array.from(
      client.getObservableQueries([
        GET_ADMIN_JOURNEY,
        GET_STEP_BLOCKS_WITH_POSITION
      ])
    ).some((observableQuery) => observableQuery.getCurrentResult().loading)
    if (pendingRead) throw new Error('editor still loading')
    try {
      // Keep both responses outside the cache until the complete authorized read succeeds.
      const [journeyRead, positionsRead] = await Promise.allSettled([
        client.query<GetAdminJourney, GetAdminJourneyVariables>({
          query: GET_ADMIN_JOURNEY,
          variables: { id },
          fetchPolicy: 'no-cache',
          context: { queryDeduplication: false }
        }),
        client.query<
          GetStepBlocksWithPosition,
          GetStepBlocksWithPositionVariables
        >({
          query: GET_STEP_BLOCKS_WITH_POSITION,
          variables: { journeyIds: [id] },
          fetchPolicy: 'no-cache',
          context: { queryDeduplication: false }
        })
      ])
      if (currentId.current !== id) throw new Error('journey changed')
      if (journeyRead.status === 'rejected') throw journeyRead.reason
      const journeyResult = journeyRead.value
      if (journeyResult.data?.journey == null) {
        setAccessDeniedId(id)
        throw new Error('access denied')
      }
      if (positionsRead.status === 'rejected') throw positionsRead.reason
      const positionsResult = positionsRead.value
      const latestActivity = getMutationActivity()
      if (
        latestActivity.pending > 0 ||
        latestActivity.revision !== activity.revision
      )
        throw new Error('pending edits')
      if (positionsResult.data == null) throw new Error('positions unavailable')
      client.cache.batch({
        update(cache) {
          cache.writeQuery({
            query: GET_ADMIN_JOURNEY,
            variables: { id },
            data: journeyResult.data
          })
          cache.writeQuery({
            query: GET_STEP_BLOCKS_WITH_POSITION,
            variables: { journeyIds: [id] },
            data: positionsResult.data
          })
        }
      })
    } catch (error) {
      if (
        currentId.current === id &&
        CombinedGraphQLErrors.is(error) &&
        error.errors.some(
          ({ message, extensions }) =>
            message === 'user is not allowed to view journey' ||
            extensions?.code === 'FORBIDDEN'
        )
      )
        setAccessDeniedId(id)
      throw error
    }
  }

  return {
    ...query,
    refresh,
    accessDenied: accessDeniedId != null && accessDeniedId === id
  }
}
