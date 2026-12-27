import { createHash } from 'node:crypto'

import type { GraphQLSchema } from 'graphql'
import { mockDeep } from 'vitest-mock-extended'

import type { Context } from '../schema/authScopes'

import {
  adminActionId,
  adminActionKind,
  adminActionScope,
  captureAdminActions
} from './adminActionScope'

describe('isolated Admin action correlation', () => {
  const id = '8d504d34-0d93-408c-b494-ac49f7e42920'

  it.each([undefined, '', 'untrusted', '8d504d34-0d93-108c-b494-ac49f7e42920'])(
    'rejects invalid correlation id %s',
    (value) => {
      const headers = new Headers(
        value === undefined ? {} : { 'x-journey-admin-action-id': value }
      )
      expect(adminActionId(headers)).toBeUndefined()
    }
  )

  it('accepts a UUID and only undo or redo intent', () => {
    expect(
      adminActionId(new Headers({ 'x-journey-admin-action-id': id }))
    ).toBe(id)
    for (const kind of ['undo', 'redo', 'update']) {
      expect(
        adminActionKind(new Headers({ 'x-journey-admin-action-kind': kind }))
      ).toBe(kind === 'update' ? undefined : kind)
    }
  })

  it('assigns distinct action hashes to standalone saves by the same actor', async () => {
    const schema = mockDeep<GraphQLSchema>()
    const field = {
      resolve: vi.fn(
        async (_parent: unknown, _args: unknown, _context: Context) => {
          await Promise.resolve()
          return adminActionScope.getStore()?.actionHash
        }
      )
    }
    schema.getMutationType.mockReturnValue({
      getFields: () => ({ save: field })
    } as never)
    captureAdminActions(schema)
    const context: Context = {
      type: 'authenticated',
      user: { id: 'actor', firstName: 'Actor', emailVerified: true },
      currentRoles: []
    }

    const hashes = [
      await field.resolve(null, {}, context),
      await field.resolve(null, {}, context)
    ]

    expect(hashes).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.stringMatching(/^[a-f0-9]{64}$/)
    ])
    expect(new Set(hashes).size).toBe(2)
    expect(adminActionScope.getStore()).toBeUndefined()
  })

  it('keeps actor-bound action scope across async saves and releases it afterwards', async () => {
    const schema = mockDeep<GraphQLSchema>()
    const field = {
      resolve: vi.fn(
        async (_parent: unknown, _args: unknown, _context: Context) => {
          await Promise.resolve()
          return adminActionScope.getStore()
        }
      )
    }
    schema.getMutationType.mockReturnValue({
      getFields: () => ({ save: field, noResolver: {} })
    } as never)
    captureAdminActions(schema)
    const context: Context = {
      type: 'authenticated',
      user: { id: 'actor', firstName: 'Actor', emailVerified: true },
      currentRoles: [],
      adminActionId: id,
      adminActionKind: 'undo'
    }
    const scope = await field.resolve(null, {}, context)
    expect(scope).toEqual({
      creatorId: 'actor',
      kind: 'undo',
      actionHash: createHash('sha256')
        .update(JSON.stringify(['actor', id]))
        .digest('hex')
    })
    expect(await field.resolve(null, {}, context)).toEqual(scope)
    expect(
      await field.resolve(
        null,
        {},
        { ...context, user: { ...context.user, id: 'other' } }
      )
    ).not.toEqual(scope)
    expect(await field.resolve(null, {}, { type: 'public' })).toBeUndefined()
    expect(adminActionScope.getStore()).toBeUndefined()
  })
})
