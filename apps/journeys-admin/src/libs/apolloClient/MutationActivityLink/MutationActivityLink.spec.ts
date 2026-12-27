import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { parse } from 'graphql'
import { Observable, Observer } from 'rxjs'

import { DebounceLink } from '../DebounceLink'
import { MutationQueueLink } from '../MutationQueueLink'

import { MutationActivityLink } from './MutationActivityLink'

const mutation = parse('mutation Save { save }')

describe('MutationActivityLink', () => {
  it('retains settlement for references first discovered after a write completes', async () => {
    const activity = new MutationActivityLink()
    let observer: Observer<ApolloLink.Result> | undefined
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new ApolloLink(
          () =>
            new Observable((sink) => {
              observer = sink
            })
        )
      ])
    })
    const before = activity.snapshot()
    const save = client.mutate({
      mutation,
      variables: { id: 'shared-host', teamId: 'team-a' }
    })
    observer?.next({ data: { save: true } })
    observer?.complete()
    await save
    expect(
      activity.snapshot(new Set(['journey-b', 'shared-host']))
    ).toMatchObject({ pending: 0, settled: before.settled + 1 })
    expect(activity.snapshot(new Set(['unrelated-journey']))).toMatchObject({
      pending: 0,
      settled: before.settled
    })
    client.stop()
  })

  it('scopes pending writes and settlement to journey and nested block references', async () => {
    const activity = new MutationActivityLink()
    const observers: Observer<ApolloLink.Result>[] = []
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new MutationQueueLink(),
        new ApolloLink(
          () =>
            new Observable((observer) => {
              observers.push(observer)
            })
        )
      ])
    })
    const journeyA = new Set(['journey-a'])
    const journeyB = new Set(['journey-b', 'heading-b'])
    const first = client.mutate({ mutation, variables: { id: 'journey-a' } })
    const queued = client.mutate({
      mutation,
      variables: { input: { blocks: [{ id: 'heading-b' }] } }
    })
    expect(observers).toHaveLength(1)
    expect(activity.snapshot(journeyA)).toMatchObject({
      pending: 1,
      settled: 0
    })
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 0
    })
    observers[0].next({ data: { save: true } })
    observers[0].complete()
    await first
    expect(observers).toHaveLength(2)
    expect(activity.snapshot(journeyA)).toMatchObject({
      pending: 0,
      settled: 1
    })
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 0
    })
    const contextWrite = client.mutate({
      mutation,
      context: { editorSnapshotJourneyId: 'journey-b', skipQueue: true }
    })
    const rejected = expect(contextWrite).rejects.toThrow('denied')
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 2,
      settled: 0
    })
    observers[2].error(new Error('denied'))
    await rejected
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 2
    })
    observers[1].next({ data: { save: true } })
    observers[1].complete()
    await queued
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 0,
      settled: 3
    })
    expect(activity.snapshot()).toEqual({ pending: 0, revision: 3, settled: 3 })
    client.stop()
  })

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
      settled: 0
    })
    await new Promise((resolve) => setTimeout(resolve, 10))

    observers[0].next({ data: { save: true } })
    observers[0].complete()
    await second
    expect(activity.snapshot()).toEqual({
      pending: 2,
      revision: 3,
      settled: 1
    })
    observers[1].error(new Error('failed'))
    await failed
    observers[2].next({ data: { save: true } })
    observers[2].complete()
    await first
    expect(activity.snapshot()).toEqual({
      pending: 0,
      revision: 3,
      settled: 3
    })
  })
})
