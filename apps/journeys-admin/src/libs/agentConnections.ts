import { useCallback } from 'react'

import { useAuth } from './auth'
import { getFirebaseAuth } from './auth/firebase'

export interface AgentConnection {
  id: string
  clientId: string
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

export function useAgentRequest(issuer: string): AgentRequest {
  const { user } = useAuth()
  const userId = user?.id
  return useCallback(
    async <T>(path: string, body: unknown): Promise<T> => {
      const auth = getFirebaseAuth()
      await auth.authStateReady()
      if (!userId || auth.currentUser?.uid !== userId)
        throw new Error('Sign in required')
      const token = await auth.currentUser.getIdToken()
      const response = await fetch(`${issuer}/connections${path}`, {
        method: 'POST',
        credentials: 'include',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      })
      if (!response.ok) throw new Error('Review current connection')
      const result = (await response.json()) as T
      if (auth.currentUser?.uid !== userId) throw new Error('Session changed')
      return result
    },
    [issuer, userId]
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
