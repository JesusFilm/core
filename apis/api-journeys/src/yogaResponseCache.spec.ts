import axios from 'axios'
import type { ExecutionResult } from 'graphql'

import { prismaMock } from '../test/prismaMock'

import { getIntegrationGoogleAccessToken } from './lib/google/googleAuth'
import { cache, yoga } from './yoga'

// The response cache is only installed outside NODE_ENV=test, so load the
// server as production would. Hoisted so it runs before `./yoga` is imported.
vi.hoisted(() => vi.stubEnv('NODE_ENV', 'production'))

// Requests here are built by hand rather than signed by the gateway.
vi.mock('@graphql-hive/gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@graphql-hive/gateway')>()),
  useHmacSignatureValidation: () => ({})
}))

vi.mock('./lib/google/googleAuth', () => ({
  getIntegrationGoogleAccessToken: vi.fn()
}))

interface Operation {
  query: string
  variables?: Record<string, unknown>
}

interface Caller {
  userId?: string
  headers?: Record<string, string>
}

const MEMBER: Caller = { userId: 'memberId' }
const OTHER_USER: Caller = { userId: 'otherUserId' }
const SIGNED_OUT: Caller = {}

async function send(
  { query, variables }: Operation,
  { userId, headers }: Caller
): Promise<ExecutionResult> {
  const payload =
    userId != null
      ? { user_id: userId, email: `${userId}@example.com` }
      : undefined
  const response = await yoga.fetch('http://localhost/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      query,
      variables,
      extensions: payload != null ? { jwt: { payload } } : undefined
    })
  })
  return (await response.json()) as ExecutionResult
}

const PICKER_TOKEN: Operation = {
  query: /* GraphQL */ `
    query ($id: ID!) {
      integrationGooglePickerToken(integrationId: $id)
    }
  `,
  variables: { id: 'integrationId' }
}

const VISITOR_EXPORT: Operation = {
  query: /* GraphQL */ `
    query ($id: ID!) {
      journeyVisitorExport(journeyId: $id)
    }
  `,
  variables: { id: 'journeyId' }
}

const VISITOR_COUNT: Operation = {
  query: /* GraphQL */ `
    query ($id: String!) {
      journeyVisitorCount(filter: { journeyId: $id })
    }
  `,
  variables: { id: 'journeyId' }
}

const EVENTS_COUNT: Operation = {
  query: /* GraphQL */ `
    query ($id: ID!) {
      journeyEventsCount(journeyId: $id)
    }
  `,
  variables: { id: 'journeyId' }
}

const REALTIME_VISITORS: Operation = {
  query: /* GraphQL */ `
    query ($id: ID!) {
      journeysPlausibleStatsRealtimeVisitors(id: $id, idType: databaseId)
    }
  `,
  variables: { id: 'journeyId' }
}

const SERVICE_SDL: Operation = { query: '{ _service { sdl } }' }

describe('yoga response cache sharing', () => {
  const cacheSet = vi.spyOn(cache, 'set')
  const axiosGet = vi.spyOn(axios, 'get')

  beforeEach(() => {
    cacheSet.mockClear()
    axiosGet.mockReset().mockResolvedValue({ data: 7 })
    vi.mocked(getIntegrationGoogleAccessToken).mockResolvedValue({
      accessToken: 'private-token',
      accountEmail: 'linked@example.com'
    })
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integrationId',
      type: 'google',
      userId: MEMBER.userId
    } as any)
    prismaMock.journey.findUnique.mockResolvedValue({
      id: 'journeyId',
      team: { userTeams: [{ userId: MEMBER.userId, role: 'manager' }] },
      userJourneys: [],
      blocks: []
    } as any)
    prismaMock.event.findMany.mockResolvedValue([])
    prismaMock.journeyVisitor.findMany.mockResolvedValue([])
    prismaMock.journeyVisitor.count.mockResolvedValue(3)
    prismaMock.event.count.mockResolvedValue(3)
  })

  afterAll(() => {
    vi.unstubAllEnvs()
  })

  describe.each([
    ['integrationGooglePickerToken', PICKER_TOKEN],
    ['journeyVisitorExport', VISITOR_EXPORT],
    ['journeyVisitorCount', VISITOR_COUNT],
    ['journeyEventsCount', EVENTS_COUNT],
    ['journeysPlausibleStatsRealtimeVisitors', REALTIME_VISITORS]
  ])('%s', (field, operation) => {
    it('does not answer a signed-out caller with a signed-in answer', async () => {
      const member = await send(operation, MEMBER)
      expect(member.errors).toBeUndefined()
      expect(member.data?.[field]).not.toBeNull()

      const signedOut = await send(operation, SIGNED_OUT)

      expect(signedOut.data?.[field] ?? null).toBeNull()
      expect(signedOut.errors?.[0].message).toMatch(/not authorized/i)
    })
  })

  it('does not answer one user with the answer of another', async () => {
    const member = await send(PICKER_TOKEN, MEMBER)
    expect(member.data).toEqual({
      integrationGooglePickerToken: 'private-token'
    })

    const other = await send(PICKER_TOKEN, OTHER_USER)

    expect(other.data ?? null).toBeNull()
    expect(other.errors).toHaveLength(1)
  })

  it('checks access again on every private read by the same user', async () => {
    await send(PICKER_TOKEN, MEMBER)
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integrationId',
      type: 'google',
      userId: OTHER_USER.userId
    } as any)

    const result = await send(PICKER_TOKEN, MEMBER)

    expect(result.data ?? null).toBeNull()
    expect(result.errors).toHaveLength(1)
  })

  it('reuses a short-lived stats answer for the user who asked for it only', async () => {
    const operation = {
      ...REALTIME_VISITORS,
      variables: { id: 'reusedJourneyId' }
    }

    await send(operation, MEMBER)
    await send(operation, MEMBER)
    expect(axiosGet).toHaveBeenCalledTimes(1)

    const other = await send(operation, OTHER_USER)
    expect(other.errors).toHaveLength(1)
  })

  it('keeps interop answers apart from signed-out answers', async () => {
    vi.stubEnv('INTEROP_TOKEN', 'interop-token')
    vi.stubEnv('NAT_ADDRESSES', '127.0.0.1')
    const operation = { query: 'query Interop { _service { sdl } }' }

    await send(operation, { headers: { 'interop-token': 'interop-token' } })
    await send(operation, SIGNED_OUT)

    const [interopKey, signedOutKey] = cacheSet.mock.calls.map(([key]) => key)
    expect(signedOutKey).toBeDefined()
    expect(signedOutKey).not.toBe(interopKey)
  })

  it('still shares public answers between signed-out callers', async () => {
    await send(SERVICE_SDL, SIGNED_OUT)
    await send(SERVICE_SDL, SIGNED_OUT)

    expect(cacheSet).toHaveBeenCalledTimes(1)
  })
})
