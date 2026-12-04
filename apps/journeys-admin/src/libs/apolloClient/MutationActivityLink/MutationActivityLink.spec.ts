import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { parse } from 'graphql'
import { Observable, Observer } from 'rxjs'

import { DebounceLink } from '../DebounceLink'
import { MutationQueueLink } from '../MutationQueueLink'

import { MutationActivityLink } from './MutationActivityLink'

const mutation = parse('mutation Save { save }')

describe('MutationActivityLink', () => {
  it('tracks debounced and queued writes until they settle, including skipped queues', async () => {
    const activity = new MutationActivityLink()
    const observers: Observer<ApolloLink.Result>[] = []
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new DebounceLink(1),
        new MutationQueueLink(),
        new ApolloLink(
          () =>
            new Observable((observer) => {
              observers.push(observer)
            })
        )
      ])
    })

    const first = client.mutate({ mutation, context: { debounceKey: 'text' } })
    const second = client.mutate({ mutation })
    const skipped = client.mutate({ mutation, context: { skipQueue: true } })
    const failed = expect(skipped).rejects.toThrow('failed')
    expect(activity.snapshot()).toEqual({
      pending: 3,
      revision: 3,
      confirmed: 0
    })
    await new Promise((resolve) => setTimeout(resolve, 10))

    observers[0].next({ data: { save: true } })
    observers[0].complete()
    await second
    expect(activity.snapshot()).toEqual({
      pending: 2,
      revision: 3,
      confirmed: 1
    })
    observers[1].error(new Error('failed'))
    await failed
    observers[2].next({ data: { save: true } })
    observers[2].complete()
    await first
    expect(activity.snapshot()).toEqual({
      pending: 0,
      revision: 3,
      confirmed: 3
    })
  })
})
