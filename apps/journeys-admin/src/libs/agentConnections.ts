import { useCallback } from 'react'

import { agentIssuer, agentOAuthPath } from './agentIssuer'
import { useAuth } from './auth'
import { getFirebaseAuth } from './auth/firebase'

export interface AgentConnection {
  id: string
  clientId: string
  clientName?: string | null
  displayName?: string | null
  mode: 'view' | 'edit'
  policy?: string
  policyVersion?: number
  status: 'active' | 'expired' | 'pending' | 'disconnected'
  version: number
  change?: { id: string; kind: string; status: 'pending' | 'complete' } | null
  credentialsPending?: boolean
  expiresAt: string
  journeys: Array<{ id: string; title: string | null }>
}
export interface AgentConnectionPage {
  titlesUnavailable?: boolean
  csrf: string
  connections: AgentConnection[]
  nextCursor: string | null
}

type AgentRequest = <T>(path: string, body: unknown) => Promise<T>
export class AgentSessionChanged extends Error {}
export class AgentConnectionRequestError extends Error {
  constructor(readonly status: number) {
    super('Review current connection')
  }
}

export async function loadAgentConnections(
  send: AgentRequest,
  after?: string,
  isCurrent: () => boolean = () => true
): Promise<{ page: AgentConnectionPage; completed: string[] }> {
  let page = await send<AgentConnectionPage>('', after ? { after } : {})
  if (after || !isCurrent()) return { page, completed: [] }
  // Completion is optional. A failed verification must not hide management.
  const completion = await send<{ connectionIds?: string[] }>('/completion', {
    csrf: page.csrf
  }).catch((error: unknown): { connectionIds?: string[] } => {
    if (error instanceof AgentSessionChanged) throw error
    return {}
  })
  const completed = completion.connectionIds ?? []
  if (!completed.length || !isCurrent()) return { page, completed: [] }
  page = await send<AgentConnectionPage>('', {})
  const cursors = new Set<string>()
  while (
    completed.some(
      (id) => !page.connections.some((connection) => connection.id === id)
    ) &&
    page.nextCursor
  ) {
    if (cursors.has(page.nextCursor)) break
    cursors.add(page.nextCursor)
    const next = await send<AgentConnectionPage>('', { after: page.nextCursor })
    page.connections.push(...next.connections)
    page.nextCursor = next.nextCursor
    page.csrf = next.csrf
    page.titlesUnavailable = page.titlesUnavailable || next.titlesUnavailable
  }
  const visibleIds = completed.filter((id) =>
    page.connections.some(
      (connection) => connection.id === id && connection.status === 'active'
    )
  )
  if (!visibleIds.length || !isCurrent()) return { page, completed: [] }
  const acknowledged = await send<{ connectionIds: string[] }>('/completion', {
    csrf: page.csrf,
    connectionIds: visibleIds
  })
  return {
    page,
    completed: acknowledged.connectionIds.filter((id) =>
      visibleIds.includes(id)
    )
  }
}

export function useAgentRequest(
  issuer: string | null,
  credentials: 'include' | 'omit' = 'include'
): AgentRequest {
  const { user } = useAuth()
  const userId = user?.id
  return useCallback(
    async <T>(path: string, body: unknown): Promise<T> => {
      const origin = agentIssuer({ MCP_ISSUER_URL: issuer ?? undefined })
      if (!origin) throw new Error('Connection service unavailable')
      const auth = getFirebaseAuth()
      try {
        await auth.authStateReady()
        if (!userId || auth.currentUser?.uid !== userId)
          throw new AgentSessionChanged('Sign in required')
        const token = await auth.currentUser.getIdToken()
        const response = await fetch(`${agentOAuthPath}/connections${path}`, {
          method: 'POST',
          credentials,
          redirect: 'error',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        })
        if (!response.ok) throw new AgentConnectionRequestError(response.status)
        const result = (await response.json()) as T
        if (auth.currentUser?.uid !== userId)
          throw new AgentSessionChanged('Session changed')
        return result
      } catch (error) {
        if (auth.currentUser?.uid !== userId)
          throw new AgentSessionChanged('Session changed')
        throw error
      }
    },
    [issuer, userId, credentials]
  )
}

export async function activeAgentGrant(
  send: AgentRequest
): Promise<'edit' | 'view' | 'none'> {
  let after: string | null = null
  let mode: 'view' | 'none' = 'none'
  const cursors = new Set<string>()
  do {
    const page: AgentConnectionPage = await send('', after ? { after } : {})
    for (const connection of page.connections) {
      if (
        connection.status !== 'active' ||
        connection.change?.status === 'pending' ||
        Date.parse(connection.expiresAt) <= Date.now() ||
        !Number.isFinite(Date.parse(connection.expiresAt))
      )
        continue
      if (connection.mode === 'edit') return 'edit'
      mode = 'view'
    }
    after = page.nextCursor
    if (after && cursors.has(after))
      throw new Error('Connection list unavailable')
    if (after) cursors.add(after)
  } while (after)
  return mode
}
