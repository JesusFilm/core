import { CombinedGraphQLErrors, gql } from '@apollo/client'
import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useRef, useState } from 'react'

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
import { getEditorSnapshotLink } from '../apolloClient/apolloClient'

import { cancelEditorDrafts } from './editorSnapshot'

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

export const ADMIN_JOURNEY_UPDATE = gql`
  query AdminJourneyUpdate($journeyId: ID!) {
    adminJourneyUpdate(journeyId: $journeyId) {
      revision
      currentRevision
      focusStepId
      agentActive
    }
  }
`
export const ADMIN_JOURNEY_UPDATE_SUBSCRIPTION = gql`
  subscription AdminJourneyUpdateSubscription($journeyId: ID!) {
    adminJourneyUpdate(journeyId: $journeyId) {
      revision
      currentRevision
      focusStepId
      agentActive
    }
  }
`
export interface JourneyUpdateNotice {
  revision: string
  currentRevision: string
  focusStepId: string | null
  agentActive: boolean
}

export function useAdminJourneyQuery(id: string, signedInUserId?: string) {
  const client = useApolloClient()
  const query = useQuery<GetAdminJourney, GetAdminJourneyVariables>(
    GET_ADMIN_JOURNEY,
    {
      variables: { id },
      skip: id == null
    }
  )
  const [accessDeniedId, setAccessDeniedId] = useState<string>()
  const [appliedUpdate, setAppliedUpdate] = useState<JourneyUpdateNotice>()
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [agentActivity, setAgentActivity] = useState<{
    id: string
    userId: string
    active: boolean
  }>()
  const retryRef = useRef<() => void>(() => undefined)
  const ready = query.data?.journey != null

  useEffect(() => {
    if (!signedInUserId || !ready || !id) return
    const activityUserId = signedInUserId
    let stopped = false
    let running = false
    let target = 0n
    let applied = 0n
    let failures = 0
    let catchUp = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let subscription: { unsubscribe: () => void } | undefined
    setRefreshFailed(false)
    setAppliedUpdate(undefined)
    setAgentActivity(undefined)
    const snapshotLink = getEditorSnapshotLink()
    const denied = (error: unknown): boolean =>
      CombinedGraphQLErrors.is(error) &&
      error.errors.some(
        ({ message, extensions }) =>
          message === 'user is not allowed to view journey' ||
          extensions?.code === 'FORBIDDEN'
      )
    const readNotice = async (): Promise<JourneyUpdateNotice> => {
      const result = await client.query<{
        adminJourneyUpdate: JourneyUpdateNotice
      }>({
        query: ADMIN_JOURNEY_UPDATE,
        variables: { journeyId: id },
        fetchPolicy: 'no-cache',
        context: { queryDeduplication: false, editorSnapshotRead: true }
      })
      if (!result.data) throw new Error('revision unavailable')
      return result.data.adminJourneyUpdate
    }
    async function reload(): Promise<void> {
      if (stopped || running || (target <= applied && !catchUp)) return
      running = true
      catchUp = false
      if (timer) clearTimeout(timer)
      try {
        const before = await readNotice()
        target =
          BigInt(before.revision) > target ? BigInt(before.revision) : target
        const activity = getMutationActivity()
        const [content, positions] = await Promise.all([
          client.query<GetAdminJourney, GetAdminJourneyVariables>({
            query: GET_ADMIN_JOURNEY,
            variables: { id },
            fetchPolicy: 'no-cache',
            context: { queryDeduplication: false, editorSnapshotRead: true }
          }),
          client.query<
            GetStepBlocksWithPosition,
            GetStepBlocksWithPositionVariables
          >({
            query: GET_STEP_BLOCKS_WITH_POSITION,
            variables: { journeyIds: [id] },
            fetchPolicy: 'no-cache',
            context: { queryDeduplication: false, editorSnapshotRead: true }
          })
        ])
        const after = await readNotice()
        if (stopped) return
        target =
          BigInt(after.revision) > target ? BigInt(after.revision) : target
        // Bracket both payloads with the shared revision. Never combine reads
        // across a commit, or overwrite a save settled during these reads.
        if (
          before.currentRevision !== after.currentRevision ||
          BigInt(after.revision) < target ||
          activity.settled !== getMutationActivity().settled
        ) {
          catchUp = true
          return
        }
        if (!content.data?.journey || !positions.data)
          throw new Error('snapshot unavailable')
        const ids = new Set([
          id,
          ...(content.data.journey.blocks ?? []).map((block) => block.id),
          ...(
            client.readQuery<GetAdminJourney>({
              query: GET_ADMIN_JOURNEY,
              variables: { id }
            })?.journey?.blocks ?? []
          ).map((block) => block.id)
        ])
        cancelEditorDrafts()
        const apply = (): void => {
          client.cache.batch({
            update(cache) {
              cache.writeQuery({
                query: GET_ADMIN_JOURNEY,
                variables: { id },
                data: content.data
              })
              cache.writeQuery({
                query: GET_STEP_BLOCKS_WITH_POSITION,
                variables: { journeyIds: [id] },
                data: positions.data
              })
            }
          })
        }
        if (snapshotLink) snapshotLink.replace(id, ids, apply, client.cache)
        else apply()
        if (BigInt(after.revision) > applied) {
          applied = BigInt(after.revision)
          setAppliedUpdate(after)
        }
        failures = 0
        setRefreshFailed(false)
      } catch (error) {
        if (stopped) return
        if (denied(error)) {
          stopped = true
          setAccessDeniedId(id)
          subscription?.unsubscribe()
          return
        }
        failures++
        if (failures >= 2) setRefreshFailed(true)
        catchUp = true
      } finally {
        running = false
        if (!stopped && (target > applied || catchUp))
          timer = setTimeout(
            () => {
              void reload()
            },
            failures ? Math.min(1000 * 2 ** failures, 10000) : 0
          )
      }
    }
    retryRef.current = () => {
      catchUp = true
      void reload()
    }
    const removeSettled = snapshotLink?.onSettled(id, () => {
      catchUp = true
      void reload()
    })
    function connect(): void {
      if (stopped) return
      subscription = client
        .subscribe<{ adminJourneyUpdate: JourneyUpdateNotice }>({
          query: ADMIN_JOURNEY_UPDATE_SUBSCRIPTION,
          variables: { journeyId: id },
          fetchPolicy: 'no-cache'
        })
        .subscribe({
          next: ({ data }) => {
            if (stopped || !data) return
            const active = data.adminJourneyUpdate.agentActive
            setAgentActivity((previous) => {
              if (!previous && !active) return previous
              if (
                previous?.id === id &&
                previous.userId === signedInUserId &&
                previous.active === active
              )
                return previous
              return { id, userId: activityUserId, active }
            })
            const revision = BigInt(data.adminJourneyUpdate.revision)
            if (revision > target) target = revision
            void reload()
          },
          error: (error) => {
            if (stopped) return
            setAgentActivity(undefined)
            if (denied(error)) {
              stopped = true
              setAccessDeniedId(id)
              return
            }
            // Recreate the operation to renew auth as well as the SSE connection.
            reconnectTimer = setTimeout(connect, 2000)
          },
          complete: () => {
            if (stopped) return
            setAgentActivity(undefined)
            reconnectTimer = setTimeout(connect, 2000)
          }
        })
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(reconnectTimer)
      subscription?.unsubscribe()
      removeSettled?.()
      retryRef.current = () => undefined
    }
    // Payload changes must not restart the subscription or its applied revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id, signedInUserId, ready])

  const retry = useCallback(() => retryRef.current(), [])
  return {
    ...query,
    appliedUpdate,
    agentActive: Boolean(
      ready &&
        accessDeniedId !== id &&
        agentActivity?.id === id &&
        agentActivity.userId === signedInUserId &&
        agentActivity.active
    ),
    refreshFailed,
    retry,
    accessDenied: accessDeniedId != null && accessDeniedId === id
  }
}
