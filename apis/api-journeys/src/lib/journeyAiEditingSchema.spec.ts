import { createRequire } from 'node:module'

import { journeyWithAcl } from '../../test/journeyWithAcl'
import { prismaMock } from '../../test/prismaMock'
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
    prismaMock.$transaction.mockImplementation((async (
      operation: (tx: typeof prismaMock) => Promise<unknown>
    ) => operation(prismaMock)) as unknown as typeof prismaMock.$transaction)
    prismaMock.journey.findUnique.mockResolvedValue(journeyWithAcl())
    prismaMock.journeyRevision.findUnique.mockResolvedValue({
      journeyId: 'journeyId',
      revision: 0n,
      lastTransactionId: null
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
