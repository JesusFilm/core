import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { parse } from 'graphql'
import { firstValueFrom, of } from 'rxjs'

import { AdminActionLink } from './AdminActionLink'

const mutation = parse('mutation Save { save }')
const query = parse('query Read { read }')

describe('Admin action identity', () => {
  it('preserves a command identity across mutations and assigns separate identities to standalone saves', async () => {
    const contexts: Array<Record<string, unknown>> = []
    const link = ApolloLink.from([
      new AdminActionLink(),
      new ApolloLink((operation) => {
        contexts.push(operation.getContext())
        return of({ data: {} })
      })
    ])
    const client = new ApolloClient({ cache: new InMemoryCache(), link })
    const execute = (
      context: Record<string, unknown> = {},
      document = mutation
    ) =>
      firstValueFrom(
        ApolloLink.execute(link, { query: document, context }, { client })
      )
    await execute({
      adminActionId: 'command',
      adminActionKind: 'undo',
      debounceKey: 'text'
    })
    await execute({ adminActionId: 'command' })
    await execute()
    await execute()
    await execute({}, query)
    expect(contexts[0]).toMatchObject({
      adminActionId: 'command',
      adminActionKind: 'undo',
      debounceKey: 'text'
    })
    expect(contexts[1].adminActionId).toBe('command')
    expect(contexts[2].adminActionId).toEqual(expect.any(String))
    expect(contexts[2].adminActionId).not.toBe(contexts[3].adminActionId)
    expect(contexts[4].adminActionId).toBeUndefined()
  })
})
