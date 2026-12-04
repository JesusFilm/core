import { ApolloClient, ApolloLink, InMemoryCache, gql } from '@apollo/client'
import { Observable, Observer } from 'rxjs'

import { DebounceLink } from './DebounceLink'
import { EditorSnapshotLink, editorDispatchLink } from './EditorSnapshotLink'

const QUERY = gql`
  query EditorBlock($id: ID!) {
    block(id: $id) {
      id
      content
    }
  }
`
const MUTATION = gql`
  mutation EditBlock($id: ID!) {
    blockUpdate(id: $id) {
      id
      content
    }
  }
`
const block = (content: string) => ({
  __typename: 'TypographyBlock',
  id: 'heading',
  content
})
function setup(debounce = false) {
  const snapshots = new EditorSnapshotLink()
  const transport =
    vi.fn<(operation: ApolloLink.Operation) => Observable<ApolloLink.Result>>()
  let observer: Observer<ApolloLink.Result> | undefined
  transport.mockImplementation(
    () =>
      new Observable((sink) => {
        observer = sink
      })
  )
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      snapshots,
      ...(debounce ? [new DebounceLink(500)] : []),
      editorDispatchLink,
      new ApolloLink(transport)
    ])
  })
  client.cache.writeQuery({
    query: QUERY,
    variables: { id: 'heading' },
    data: { block: block('Original') }
  })
  return {
    client,
    snapshots,
    transport,
    respond: (data: ApolloLink.Result) => {
      observer?.next(data)
      observer?.complete()
    },
    replace: () =>
      snapshots.replace(
        'journey',
        new Set(['heading']),
        () =>
          client.cache.writeQuery({
            query: QUERY,
            variables: { id: 'heading' },
            data: { block: block('Agent') }
          }),
        client.cache
      ),
    read: () =>
      client.cache.readQuery({
        query: QUERY,
        variables: { id: 'heading' },
        optimistic: true
      })
  }
}

describe('editor snapshot response ordering', () => {
  afterEach(() => vi.useRealTimers())

  it('removes an in-flight optimistic draft and prevents its late response overwriting the applied snapshot', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const otherJourneySettled = vi.fn()
    view.snapshots.onSettled('other-journey', otherJourneySettled)
    const save = view.client.mutate({
      mutation: MUTATION,
      variables: { id: 'heading' },
      optimisticResponse: { blockUpdate: block('Draft') }
    })
    expect(view.read()).toMatchObject({ block: { content: 'Draft' } })
    view.replace()
    await save
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.respond({ data: { blockUpdate: block('Stale') } })
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    expect(settled).toHaveBeenCalledOnce()
    expect(otherJourneySettled).not.toHaveBeenCalled()
  })

  it('discards a queued draft without dispatching it', async () => {
    vi.useFakeTimers()
    const view = setup(true)
    const save = view.client.mutate({
      mutation: MUTATION,
      variables: { id: 'heading' },
      context: { debounceKey: 'TypographyBlock:heading' },
      optimisticResponse: { blockUpdate: block('Draft') }
    })
    view.replace()
    await save
    await vi.advanceTimersByTimeAsync(1000)
    expect(view.transport).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
  })

  it('replaces an older cache-writing query with the applied snapshot', async () => {
    const view = setup()
    const read = view.client.query({
      query: QUERY,
      variables: { id: 'heading' },
      fetchPolicy: 'network-only'
    })
    view.replace()
    await read
    view.respond({ data: { block: block('Old query') } })
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
  })
})
