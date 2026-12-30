import { createRequire } from 'node:module'

import type { Plugin } from 'graphql-yoga'

import { journeyWithAcl } from '../../test/journeyWithAcl'
import { prismaMock } from '../../test/prismaMock'
import { connectionMembershipCachePolicy } from '../schema/journey/agentEligibleJourneys.query'
import { schema } from '../schema/schema'

// Pothos constructs the schema with the CommonJS GraphQL runtime.
const { graphql } = createRequire(import.meta.url)(
  'graphql'
) as typeof import('graphql')

const query =
  '{ journeyAiEditing(id: "journeyId") { enabled status generation revision } }'
const mutation =
  'mutation { journeyAiEditingSet(id: "journeyId", enabled: true, expectedRevision: "0", expectedGeneration: "0", requestId: "69f56b54-430f-4e85-8cb2-e38cbb4e70a3") { status } }'
const editor = {
  type: 'authenticated',
  user: { id: 'userId', email: 'editor@example.com', emailVerified: true },
  currentRoles: []
}

describe('private Admin update query', () => {
  const source =
    '{ adminJourneyUpdate(journeyId: "journeyId") { revision currentRevision focusStepId } }'

  it.each([
    { type: 'public' },
    { type: 'interop' },
    { ...editor, user: { ...editor.user, email: null } }
  ])('denies non-Admin identities', async (contextValue) => {
    const result = await graphql({ schema, source, contextValue })
    expect(result.errors?.[0].message).toContain('Not authorized')
    expect(prismaMock.journeyRevision.findUnique).not.toHaveBeenCalled()
  })

  it('reads the latest marker through the normal authenticated schema', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(journeyWithAcl())
    prismaMock.userRole.findUnique.mockResolvedValue(null)
    prismaMock.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journeyId',
      revision: 9n,
      lastTransactionId: null,
      lastMcpRevision: 8n,
      lastMcpFocusStepId: 'step'
    })
    const result = await graphql({ schema, source, contextValue: editor })
    expect(result.errors).toBeUndefined()
    expect(result.data?.adminJourneyUpdate).toEqual({
      revision: '8',
      currentRevision: '9',
      focusStepId: 'step'
    })
  })
})

describe('human-only AI editing GraphQL boundary', () => {
  it.each([
    { type: 'public' },
    { type: 'interop', user: editor.user },
    { ...editor, user: { ...editor.user, email: null } }
  ])(
    'denies untrusted or anonymous identity on reads and changes',
    async (contextValue) => {
      for (const source of [query, mutation]) {
        const result = await graphql({ schema, source, contextValue })
        expect(result.errors?.[0].message).toContain('Not authorized')
        expect(result.data).toBeNull()
      }
      expect(prismaMock.journey.update).not.toHaveBeenCalled()
    }
  )

  it('fails closed when the permission authority was not installed', async () => {
    const result = await graphql({
      schema,
      source: mutation,
      contextValue: editor
    })
    expect(result.errors?.[0].extensions.code).toBe(
      'PERMISSION_AUTHORITY_UNAVAILABLE'
    )
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('reads private setting state only through the narrow authenticated query', async () => {
    prismaMock.$transaction.mockImplementation(
      async (operation: (tx: typeof prismaMock) => Promise<unknown>) =>
        operation(prismaMock)
    )
    prismaMock.journey.findUnique.mockResolvedValue(journeyWithAcl())
    prismaMock.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journeyId',
      revision: 0n,
      lastTransactionId: null,
      lastMcpRevision: null,
      lastMcpFocusStepId: null
    })
    prismaMock.mcpPermissionExecution.findFirst.mockResolvedValue(null)
    const result = await graphql({
      schema,
      source: query,
      contextValue: editor
    })
    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyAiEditing).toEqual({
      enabled: false,
      status: 'OFF',
      generation: '0',
      revision: '0'
    })
  })

  it('rejects eligibility fields in mass-update and content/history input', async () => {
    const result = await graphql({
      schema,
      source:
        'mutation { journeyUpdate(id: "journeyId", input: { aiEditingEnabled: true }) { id } }',
      contextValue: editor
    })
    expect(result.errors?.[0].message).toContain('aiEditingEnabled')
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })
})

describe('personal dynamic membership GraphQL boundary', () => {
  const connectionKey = 'a'.repeat(64)
  const source = `query Membership($cursor: String) {
    agentEligibleJourneys(connectionKey: "${connectionKey}", cursor: $cursor) {
      journeys { id teamId title } nextCursor snapshot
    }
  }`

  beforeEach(() => {
    vi.stubEnv(
      'JOURNEYS_MCP_INTERNAL_SECRET',
      'synthetic-personal-membership-signing-secret'
    )
    prismaMock.$transaction.mockImplementation(
      async (operation: (tx: typeof prismaMock) => Promise<unknown>) =>
        operation(prismaMock)
    )
    prismaMock.journeyProfile.findUnique.mockResolvedValue({
      acceptedTermsAt: new Date()
    } as never)
  })

  afterEach(() => vi.unstubAllEnvs())

  it.each([{ type: 'public' }, { type: 'interop', user: editor.user }])(
    'denies non-human requests before discovery',
    async (contextValue) => {
      const result = await graphql({ schema, source, contextValue })
      expect(result.errors?.[0].message).toContain('Not authorized')
      expect(prismaMock.journey.findMany).not.toHaveBeenCalled()
    }
  )

  it('returns an empty policy membership without making a grant or changing a journey', async () => {
    prismaMock.journey.findMany.mockResolvedValue([])
    const result = await graphql({ schema, source, contextValue: editor })
    expect(result.errors).toBeUndefined()
    expect(result.data?.agentEligibleJourneys).toMatchObject({
      journeys: [],
      nextCursor: null
    })
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('paginates current human rights and requires restart after a membership change or actor switch', async () => {
    const journeys = Array.from({ length: 51 }, (_, index) => ({
      id: `journey-${String(index).padStart(3, '0')}`,
      teamId: 'team',
      title: `Title ${index}`,
      aiEditingGeneration: 1n,
      status: 'published',
      revision: { revision: 1n }
    }))
    prismaMock.journey.findMany.mockResolvedValue(journeys as never)
    const read = (cursor?: unknown, contextValue = editor) =>
      graphql({ schema, source, contextValue, variableValues: { cursor } })
    const first = await read()
    expect(first.errors).toBeUndefined()
    const firstPage = first.data?.agentEligibleJourneys as {
      journeys: unknown[]
      nextCursor: string
    }
    expect(firstPage.journeys).toHaveLength(50)
    const second = await read(firstPage.nextCursor)
    expect(second.data?.agentEligibleJourneys).toMatchObject({
      journeys: [{ id: 'journey-050' }],
      nextCursor: null
    })
    expect(prismaMock.journey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          aiEditingEnabled: true,
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                {
                  userJourneys: {
                    some: { userId: editor.user.id, role: 'editor' }
                  }
                }
              ])
            })
          ])
        })
      })
    )
    const other = await read(firstPage.nextCursor, {
      ...editor,
      user: { ...editor.user, id: 'other-owner' }
    })
    expect(other.errors?.[0].extensions.code).toBe('REVISION_CONFLICT')
    journeys.shift()
    const changed = await read(firstPage.nextCursor)
    expect(changed.errors?.[0].extensions.code).toBe('REVISION_CONFLICT')
    expect(changed.data).toBeNull()
  })

  it('denies missing current terms without enumerating private membership', async () => {
    prismaMock.journeyProfile.findUnique.mockResolvedValue(null)
    const result = await graphql({ schema, source, contextValue: editor })
    expect(result.errors?.[0].message).toBe('Access denied')
    expect(prismaMock.journey.findMany).not.toHaveBeenCalled()
  })

  it('rechecks identities and permission loss through the production cache policy', async () => {
    const require = createRequire(import.meta.url)
    const { createYoga } =
      require('graphql-yoga') as typeof import('graphql-yoga')
    const cacheRequire = createRequire(
      require.resolve('@graphql-yoga/plugin-response-cache')
    )
    const { useResponseCache } = cacheRequire('@envelop/response-cache') as {
      useResponseCache: (options: {
        session: () => null
        ttlPerSchemaCoordinate: Record<string, number>
      }) => Plugin
    }
    const yoga = createYoga({
      schema,
      plugins: [
        useResponseCache({
          session: () => null,
          ttlPerSchemaCoordinate: connectionMembershipCachePolicy
        })
      ]
    })
    // Exercise the GraphQL execution plugin directly, without an HTTP harness.
    const read = async (contextValue: typeof editor) => {
      const execution = yoga.getEnveloped({ ...contextValue })
      return execution.execute({
        schema,
        document: execution.parse(source),
        contextValue: await execution.contextFactory()
      })
    }
    prismaMock.journey.findMany.mockResolvedValue([
      {
        id: 'private',
        teamId: 'team',
        title: 'Private membership sentinel',
        aiEditingGeneration: 1n,
        revision: { revision: 1n },
        status: 'draft'
      }
    ] as never)
    expect(JSON.stringify(await read(editor))).toContain(
      'Private membership sentinel'
    )
    prismaMock.journey.findMany.mockResolvedValue([])
    expect(
      JSON.stringify(
        await read({ ...editor, user: { ...editor.user, id: 'other-owner' } })
      )
    ).not.toContain('Private membership sentinel')
    expect(JSON.stringify(await read(editor))).not.toContain(
      'Private membership sentinel'
    )
    expect(prismaMock.journey.findMany).toHaveBeenCalledTimes(3)
  })
})
