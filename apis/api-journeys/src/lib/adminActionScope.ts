import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'

import type { GraphQLSchema } from 'graphql'

import type { Context } from '../schema/authScopes'

export const adminActionScope = new AsyncLocalStorage<{
  actionHash: string
  creatorId: string
  kind?: 'undo' | 'redo'
}>()

/** Correlation is descriptive only. Existing resolvers still authorize each write. */
export function captureAdminActions(schema: GraphQLSchema): void {
  for (const field of Object.values(
    schema.getMutationType()?.getFields() ?? {}
  )) {
    const resolve = field.resolve
    if (!resolve) continue
    field.resolve = (parent, args, context: Context, info) => {
      if (context.type !== 'authenticated')
        return resolve(parent, args, context, info)
      const operationId = context.adminActionId ?? randomUUID()
      const actionHash = createHash('sha256')
        .update(JSON.stringify([context.user.id, operationId]))
        .digest('hex')
      return adminActionScope.run(
        {
          actionHash,
          creatorId: context.user.id,
          kind: context.adminActionKind
        },
        () => resolve(parent, args, context, info)
      )
    }
  }
}

export function adminActionId(headers: Headers): string | undefined {
  const value = headers.get('x-journey-admin-action-id')
  return value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value
    )
    ? value
    : undefined
}

export function adminActionKind(headers: Headers): 'undo' | 'redo' | undefined {
  const value = headers.get('x-journey-admin-action-kind')
  return value === 'undo' || value === 'redo' ? value : undefined
}
