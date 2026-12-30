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
import { beginMutationActivityRead, getMutationActivity } from '../apolloClient'
import { getEditorSnapshotLink } from '../apolloClient/apolloClient'

import { cancelEditorDrafts, hasUnsavedEditorDraft } from './editorSnapshot'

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

function getJourneyEntityIds(journey?: GetAdminJourney['journey']): string[] {
  return [
    ...(journey?.blocks ?? []),
    ...(journey?.chatButtons ?? []),
    ...(journey?.userJourneys ?? []),
    ...(journey?.journeyCustomizationFields ?? []),
    journey?.host,
    journey?.team,
    journey?.journeyTheme,
    journey?.primaryImageBlock,
    journey?.creatorImageBlock,
    journey?.logoImageBlock,
    journey?.menuStepBlock
  ].flatMap((entity) => (entity == null ? [] : [entity.id]))
}

export function useAdminJourneyQuery(id: string, signedInUserId?: string) {
  const client = useApolloClient()
  const [loadedFor, setLoadedFor] = useState<{ id: string; userId: string }>()
  const ready = loadedFor?.id === id && loadedFor?.userId === signedInUserId
  const query = useQuery<GetAdminJourney, GetAdminJourneyVariables>(
    GET_ADMIN_JOURNEY,
    {
      variables: { id },
      skip: id == null || !ready
    }
  )
  const [deniedFor, setDeniedFor] = useState<{ id: string; userId: string }>()
  const accessDenied =
    deniedFor != null &&
    deniedFor.id === id &&
    deniedFor.userId === signedInUserId
  const [appliedUpdate, setAppliedUpdate] = useState<JourneyUpdateNotice>()
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [agentActivity, setAgentActivity] = useState<{
    id: string
    userId: string
    active: boolean
  }>()
  const retryRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    if (!signedInUserId || !id) return
    const activityUserId = signedInUserId
    let stopped = false
    let running = false
    let initialized = false
    let targetRevision = 0n
    let appliedRevision = 0n
    let targetMcpRevision = 0n
    let appliedMcpRevision = 0n
    let failures = 0
    let catchUp = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let activityExpiryTimer: ReturnType<typeof setTimeout> | undefined
    let subscription: { unsubscribe: () => void } | undefined
    let subscriptionGeneration = 0
    let mutationRead: ReturnType<typeof beginMutationActivityRead> | undefined
    setLoadedFor(undefined)
    setDeniedFor(undefined)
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
    const recordTarget = (notice: JourneyUpdateNotice): void => {
      const revision = BigInt(notice.currentRevision)
      const mcpRevision = BigInt(notice.revision)
      if (revision > targetRevision) targetRevision = revision
      if (mcpRevision > targetMcpRevision) targetMcpRevision = mcpRevision
    }
    async function reload(): Promise<void> {
      if (stopped || running || (targetRevision <= appliedRevision && !catchUp))
        return
      running = true
      catchUp = false
      if (timer) clearTimeout(timer)
      let waitingForEdits = false
      try {
        mutationRead = beginMutationActivityRead()
        const ids = new Set([
          id,
          ...getJourneyEntityIds(
            client.readQuery<GetAdminJourney>({
              query: GET_ADMIN_JOURNEY,
              variables: { id }
            })?.journey
          )
        ])
        const settledBeforeRead = getMutationActivity().settled
        const activity = getMutationActivity(ids)
        if (
          (!initialized || targetMcpRevision <= appliedMcpRevision) &&
          (activity.pending > 0 || hasUnsavedEditorDraft())
        ) {
          waitingForEdits = true
          catchUp = true
          return
        }
        const before = await readNotice()
        recordTarget(before)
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
        recordTarget(after)
        const revision = BigInt(after.currentRevision)
        const mcpRevision = BigInt(after.revision)
        const hasNewMcpEdit = initialized && mcpRevision > appliedMcpRevision
        for (const entityId of getJourneyEntityIds(content.data?.journey))
          ids.add(entityId)
        const latestActivity = getMutationActivity(ids)
        // Bracket both payloads with the shared revision. Never combine reads
        // across a commit, or overwrite a save settled during these reads.
        if (
          before.currentRevision !== after.currentRevision ||
          revision < targetRevision ||
          latestActivity.settled > settledBeforeRead
        ) {
          catchUp = true
          return
        }
        if (
          !hasNewMcpEdit &&
          (latestActivity.pending > 0 || hasUnsavedEditorDraft())
        ) {
          waitingForEdits = true
          catchUp = true
          return
        }
        if (!content.data?.journey || !positions.data)
          throw new Error('snapshot unavailable')
        if (hasNewMcpEdit) cancelEditorDrafts()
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
        if (snapshotLink)
          snapshotLink.replace(id, ids, apply, client.cache, [
            GET_ADMIN_JOURNEY,
            GET_STEP_BLOCKS_WITH_POSITION
          ])
        else apply()
        appliedRevision = revision
        appliedMcpRevision = mcpRevision
        if (!initialized) {
          initialized = true
          setLoadedFor({ id, userId: activityUserId })
        }
        if (hasNewMcpEdit) {
          setAppliedUpdate(after)
        }
        failures = 0
        setRefreshFailed(false)
      } catch (error) {
        if (stopped) return
        if (denied(error)) {
          stopped = true
          setDeniedFor({ id, userId: activityUserId })
          subscription?.unsubscribe()
          return
        }
        failures++
        if (failures >= 2) setRefreshFailed(true)
        catchUp = true
      } finally {
        mutationRead?.release()
        mutationRead = undefined
        running = false
        if (!stopped && (targetRevision > appliedRevision || catchUp)) {
          // Recheck local edits without fetching another snapshot while blocked.
          const delay = waitingForEdits
            ? 250
            : failures
              ? Math.min(1000 * 2 ** failures, 10000)
              : 0
          timer = setTimeout(() => {
            void reload()
          }, delay)
        }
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
    function reconnect(error?: unknown): void {
      if (stopped) return
      if (denied(error)) {
        clearTimeout(activityExpiryTimer)
        clearTimeout(reconnectTimer)
        setAgentActivity(undefined)
        stopped = true
        mutationRead?.release()
        setDeniedFor({ id, userId: activityUserId })
        subscription?.unsubscribe()
        return
      }
      activityExpiryTimer ??= setTimeout(() => {
        setAgentActivity(undefined)
      }, 30_000)
      reconnectTimer ??= setTimeout(() => {
        reconnectTimer = undefined
        subscription?.unsubscribe()
        connect()
      }, 2000)
    }
    function connect(): void {
      if (stopped) return
      const generation = ++subscriptionGeneration
      const isActiveSubscription = (): boolean =>
        !stopped && generation === subscriptionGeneration
      const handleDisconnect = (error?: unknown): void => {
        if (!isActiveSubscription()) return
        subscriptionGeneration++
        reconnect(error)
      }
      subscription = client
        .subscribe<{ adminJourneyUpdate: JourneyUpdateNotice }>({
          query: ADMIN_JOURNEY_UPDATE_SUBSCRIPTION,
          variables: { journeyId: id },
          fetchPolicy: 'no-cache',
          context: { retryAttempts: 0 }
        })
        .subscribe({
          next: ({ data, error }) => {
            if (!isActiveSubscription()) return
            if (error) {
              handleDisconnect(error)
              return
            }
            if (!data) return
            clearTimeout(activityExpiryTimer)
            activityExpiryTimer = undefined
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
            recordTarget(data.adminJourneyUpdate)
            void reload()
          },
          error: handleDisconnect,
          complete: handleDisconnect
        })
    }
    connect()
    void reload()
    return () => {
      stopped = true
      mutationRead?.release()
      clearTimeout(timer)
      clearTimeout(reconnectTimer)
      clearTimeout(activityExpiryTimer)
      subscription?.unsubscribe()
      removeSettled?.()
      retryRef.current = () => undefined
    }
    // Payload changes must not restart the subscription or its applied revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id, signedInUserId])

  const retry = useCallback(() => retryRef.current(), [])
  return {
    ...query,
    data: ready && !accessDenied ? query.data : undefined,
    loading: !ready && !refreshFailed && !accessDenied ? true : query.loading,
    appliedUpdate,
    agentActive: Boolean(
      ready &&
        !accessDenied &&
        agentActivity?.id === id &&
        agentActivity.userId === signedInUserId &&
        agentActivity.active
    ),
    refreshFailed,
    retry,
    accessDenied
  }
}
