import {
  ApolloClient,
  ApolloLink,
  CombinedGraphQLErrors,
  HttpLink,
  NormalizedCacheObject
} from '@apollo/client'
import { EntityStore, StoreObject } from '@apollo/client/cache'
import { SetContextLink } from '@apollo/client/link/context'
import { ErrorLink } from '@apollo/client/link/error'
import { getMainDefinition } from '@apollo/client/utilities'
import { print } from 'graphql'
import { createClient } from 'graphql-sse'
import { useEffect, useMemo } from 'react'
import { Observable } from 'rxjs'

import { isDevHost } from '@core/shared/dev-hosts'

import { getFirebaseAuth, logout } from '../auth/firebase'

import { AdminActionLink } from './AdminActionLink'
import { cache } from './cache'
import { DebounceLink } from './DebounceLink'
import { EditorSnapshotLink, editorDispatchLink } from './EditorSnapshotLink'
import { MutationActivityLink } from './MutationActivityLink/MutationActivityLink'
import { MutationQueueLink } from './MutationQueueLink'

const ssrMode = typeof window === 'undefined'
let apolloClient: ApolloClient
let browserDebounceLink: DebounceLink | undefined
let browserMutationActivityLink: MutationActivityLink | undefined
let browserEditorSnapshotLink: EditorSnapshotLink | undefined

export function getEditorSnapshotLink(): EditorSnapshotLink | undefined {
  return browserEditorSnapshotLink
}

const DEFAULT_DEBOUNCE_TIMEOUT = 500

interface GatewayUrlLocation {
  hostname: string
  protocol: 'http:' | 'https:'
}

function getDefaultLocation(): GatewayUrlLocation | undefined {
  if (typeof window === 'undefined') return undefined
  return {
    hostname: window.location.hostname,
    protocol: window.location.protocol as 'http:' | 'https:'
  }
}

/**
 * Resolves the api-gateway URL for the Apollo HTTP + SSE links.
 *
 * 1. Explicit override: `NEXT_PUBLIC_GATEWAY_URL` always wins.
 * 2. Browser dev with a hostname listed in `NEXT_PUBLIC_DEV_HOSTS`
 *    (Doppler dev config): derive the gateway URL from the current
 *    window so a phone / tablet loading the bundle over the tailnet
 *    hits the dev machine's gateway port (4000) at the same hostname,
 *    not `localhost`. The secret is only set in dev's Doppler config,
 *    so `isDevHost` returns false everywhere else — absence of the
 *    secret IS the gate.
 * 3. Fallback: `http://localhost:4000` (today's behavior — preserves
 *    SSR and non-dev hosts).
 *
 * See docs/development/tailscale-dev-access.md.
 *
 * `location` is injectable for tests; defaults to `window.location` when
 * available, otherwise `undefined` (SSR).
 */
export function resolveGatewayUrl(
  location: GatewayUrlLocation | undefined = getDefaultLocation()
): string {
  if (
    process.env.NEXT_PUBLIC_GATEWAY_URL != null &&
    process.env.NEXT_PUBLIC_GATEWAY_URL !== ''
  )
    return process.env.NEXT_PUBLIC_GATEWAY_URL

  if (location != null && isDevHost(location.hostname))
    return `${location.protocol}//${location.hostname}:4000`

  return 'http://localhost:4000'
}

// Custom Apollo Link for Server-Sent Events using graphql-sse.
// A new graphql-sse Client is created per request so each subscription
// captures its own auth headers in a closure, avoiding race conditions
// between concurrent subscriptions sharing mutable state. A subscription
// that must not re-send after a dropped connection sets `retryAttempts` in
// its operation context, as DebounceLink reads its options from the context.
export class SSELink extends ApolloLink {
  private url: string

  constructor(url: string) {
    super()
    this.url = url
  }

  public request(
    operation: ApolloLink.Operation,
    _forward: ApolloLink.ForwardFunction
  ): Observable<ApolloLink.Result> {
    const { headers = {}, retryAttempts } = operation.getContext()
    const client = createClient({
      url: this.url,
      ...(retryAttempts != null ? { retryAttempts } : {}),
      headers: () => ({
        ...headers,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      })
    })

    return new Observable<ApolloLink.Result>((observer) => {
      const unsubscribe = client.subscribe(
        {
          query: print(operation.query),
          variables: operation.variables,
          operationName: operation.operationName
        },
        {
          next: (data) => {
            observer.next(data as ApolloLink.Result)
          },
          error: (error) => {
            observer.error(
              error instanceof Error ? error : new Error(String(error))
            )
          },
          complete: () => {
            observer.complete()
          }
        }
      )

      // Return cleanup function
      return () => {
        unsubscribe()
      }
    })
  }
}

// Creates the error link that handles UNAUTHENTICATED errors by logging the
// user out and propagating a settled error observable.
export function createErrorLink(): ApolloLink {
  return new ErrorLink(({ error }) => {
    if (
      !ssrMode &&
      CombinedGraphQLErrors.is(error) &&
      error.errors.some((e) => e.extensions?.code === 'UNAUTHENTICATED')
    ) {
      void logout()
      // Propagate a settled error so any awaiting promise rejects cleanly
      // while logout() clears the Firebase token and redirects to sign-in
      return new Observable((observer) => {
        observer.error(new Error('Session expired'))
      })
    }
  })
}

export function createApolloClient(token?: string): ApolloClient {
  const gatewayUrl = resolveGatewayUrl()

  // Create HTTP link for queries and mutations
  const httpLink = new HttpLink({
    uri: gatewayUrl
  })

  // Create SSE link for subscriptions using graphql-sse
  const sseLink = new SSELink(gatewayUrl)

  const authLink = new SetContextLink(
    async ({ headers, adminActionId, adminActionKind, expectedUserId }) => {
      const auth = ssrMode ? undefined : getFirebaseAuth()
      if (expectedUserId != null) await auth?.authStateReady()
      const firebaseUser = auth?.currentUser
      if (
        !ssrMode &&
        expectedUserId != null &&
        firebaseUser?.uid !== expectedUserId
      )
        throw new Error('Session changed')
      const firebaseToken = ssrMode
        ? token
        : ((await firebaseUser?.getIdToken()) ?? token)
      if (
        !ssrMode &&
        expectedUserId != null &&
        getFirebaseAuth().currentUser?.uid !== expectedUserId
      )
        throw new Error('Session changed')

      return {
        headers: {
          ...(!ssrMode ? headers : []),
          'x-graphql-client-name': 'journeys-admin',
          ...(adminActionId != null
            ? { 'x-journey-admin-action-id': adminActionId }
            : {}),
          ...(adminActionKind === 'undo' || adminActionKind === 'redo'
            ? { 'x-journey-admin-action-kind': adminActionKind }
            : {}),
          'x-graphql-client-version':
            process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? '',
          Authorization:
            firebaseToken != null ? `JWT ${firebaseToken}` : undefined
        }
      }
    }
  )

  const errorLink = createErrorLink()

  const mutationQueueLink = new MutationQueueLink()
  const mutationActivityLink = new MutationActivityLink()
  const debounceLink = new DebounceLink(DEFAULT_DEBOUNCE_TIMEOUT)
  const editorSnapshotLink = new EditorSnapshotLink()
  if (!ssrMode) browserEditorSnapshotLink = editorSnapshotLink
  if (!ssrMode) browserDebounceLink = debounceLink
  if (!ssrMode) browserMutationActivityLink = mutationActivityLink

  // Split link: use SSE for subscriptions, HTTP for queries/mutations
  const splitLink = ApolloLink.split(
    ({ query }) => {
      const definition = getMainDefinition(query)
      return (
        definition.kind === 'OperationDefinition' &&
        definition.operation === 'subscription'
      )
    },
    sseLink,
    httpLink
  )

  const link = ApolloLink.from([
    errorLink,
    editorSnapshotLink,
    mutationActivityLink,
    new AdminActionLink(),
    debounceLink,
    mutationQueueLink,
    editorDispatchLink,
    authLink,
    splitLink
  ])

  return new ApolloClient({
    ssrMode,
    link,
    cache: cache(),

    devtools: {
      enabled: true
    }
  })
}

/**
 * Whether the browser client holds a queued or unacknowledged debounced write
 * that a reload could drop.
 */
export function hasPendingDebouncedWrites(): boolean {
  return browserDebounceLink?.hasPending() ?? false
}

export function getMutationActivity(): {
  pending: number
  revision: number
  settled: number
} {
  return (
    browserMutationActivityLink?.snapshot() ?? {
      pending: 0,
      revision: 0,
      settled: 0
    }
  )
}

interface InitializeApolloOptions {
  token?: string
  initialState?: NormalizedCacheObject
}

export function initializeApollo({
  token,
  initialState
}: InitializeApolloOptions): ApolloClient {
  const _apolloClient = apolloClient ?? createApolloClient(token)

  // If your page has Next.js data fetching methods that use Apollo Client,
  // the initial state gets hydrated here
  if (initialState != null) {
    // Restore the cache using the data passed from
    // getStaticProps/getServerSideProps combined with the existing cached data
    // https://github.com/apollographql/apollo-client/issues/9797#issuecomment-1156604315
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see gh ^
    const currentStore: EntityStore = (_apolloClient.cache as any).data

    Object.keys(initialState).forEach((dataId) => {
      currentStore.merge(dataId, initialState[dataId] as StoreObject)
    })
  }
  // For SSG and SSR always create a new Apollo Client
  if (typeof window === 'undefined') return _apolloClient
  // Create the Apollo Client once in the client
  if (apolloClient == null) apolloClient = _apolloClient
  return _apolloClient
}

export function useApollo({
  token,
  initialState
}: InitializeApolloOptions): ApolloClient {
  const store = useMemo(
    () => initializeApollo({ token, initialState }),
    [token, initialState]
  )

  useEffect(() => {
    if (initialState == null) return
    // Notify mounted queries after merging the server cache during render.
    store.cache.batch({ update: () => undefined })
  }, [store, initialState])

  return store
}
