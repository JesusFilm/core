import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { type TadaDocumentNode } from 'gql.tada'
import { print } from 'graphql'

import { env } from '../env'
import { getFirebaseClient } from '../services/firebase'
import { toErrorMessage } from '../utils/errorMessage'

interface GraphQLResponseError {
  message: string
}

export class GraphQLClientError extends Error {
  constructor(
    message: string,
    readonly response: { status: number; errors?: GraphQLResponseError[] }
  ) {
    super(message)
    this.name = 'GraphQLClientError'
  }
}

export class GraphQLTransportError extends Error {
  constructor(
    message: string,
    readonly endpoint: string,
    cause: unknown
  ) {
    super(message, { cause })
    this.name = 'GraphQLTransportError'
  }

  get causeCode(): string | undefined {
    const code = (this.cause as { code?: unknown } | null | undefined)?.code
    return typeof code === 'string' ? code : undefined
  }
}

export interface GraphQLClient {
  request: <Result, Variables = Record<string, unknown>>(
    document: string | TadaDocumentNode<Result, Variables>,
    variables?: Variables
  ) => Promise<Result>
}

let cachedFirebaseAuthToken: string | undefined
let cachedFirebaseAuthTokenIssueTime: number | undefined
let cachedGraphQLClient: GraphQLClient | undefined
let cachedGraphQLClientAuthToken: string | undefined

async function getFirebaseAuthToken(): Promise<string> {
  const now = Date.now()
  const TOKEN_EXPIRY_MS = 55 * 60 * 1000
  if (
    cachedFirebaseAuthToken &&
    cachedFirebaseAuthTokenIssueTime &&
    now - cachedFirebaseAuthTokenIssueTime < TOKEN_EXPIRY_MS
  ) {
    return cachedFirebaseAuthToken
  }

  const { FIREBASE_EMAIL: email, FIREBASE_PASSWORD: password } = env

  const auth = getAuth(getFirebaseClient())
  const userCredential = await signInWithEmailAndPassword(auth, email, password)
  cachedFirebaseAuthToken = await userCredential.user.getIdToken()
  cachedFirebaseAuthTokenIssueTime = Date.now()
  return cachedFirebaseAuthToken
}

export const GRAPHQL_REQUEST_TIMEOUT_MS = 60_000

interface GraphQLResponseBody {
  data?: unknown
  errors?: GraphQLResponseError[]
}

async function parseResponseBody(
  response: Response
): Promise<GraphQLResponseBody | undefined> {
  try {
    return (await response.json()) as GraphQLResponseBody
  } catch {
    return undefined
  }
}

export function createGraphQLClient(
  endpoint: string,
  headers: Record<string, string>,
  { timeoutMs = GRAPHQL_REQUEST_TIMEOUT_MS }: { timeoutMs?: number } = {}
): GraphQLClient {
  return {
    async request(document, variables) {
      let response: Response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            query: typeof document === 'string' ? document : print(document),
            variables
          }),
          signal: AbortSignal.timeout(timeoutMs)
        })
      } catch (error) {
        const isTimeout =
          error instanceof Error && error.name === 'TimeoutError'
        throw new GraphQLTransportError(
          isTimeout
            ? `GraphQL request to ${endpoint} timed out after ${timeoutMs}ms`
            : `GraphQL request to ${endpoint} failed: ${toErrorMessage(error)}`,
          endpoint,
          error
        )
      }
      const body = await parseResponseBody(response)
      const errors = body?.errors
      if (!response.ok) {
        throw new GraphQLClientError(
          `GraphQL request failed: ${response.status} ${response.statusText}`,
          {
            status: response.status,
            ...(errors != null && errors.length > 0 ? { errors } : {})
          }
        )
      }
      if (body == null) {
        throw new GraphQLClientError(
          `GraphQL response was not valid JSON (${response.status} ${response.statusText})`,
          { status: response.status }
        )
      }
      if (errors != null && errors.length > 0) {
        throw new GraphQLClientError(errors[0].message, {
          status: response.status,
          errors
        })
      }
      return body.data as never
    }
  }
}

export async function getGraphQLClient(): Promise<GraphQLClient> {
  try {
    const authToken = await getFirebaseAuthToken()
    if (cachedGraphQLClient && cachedGraphQLClientAuthToken === authToken) {
      return cachedGraphQLClient
    }
    cachedGraphQLClient = createGraphQLClient(env.GRAPHQL_ENDPOINT, {
      Authorization: `JWT ${authToken}`,
      'x-graphql-client-name': 'video-importer'
    })
    cachedGraphQLClientAuthToken = authToken
    return cachedGraphQLClient
  } catch (error) {
    console.error('Error getting GraphQL client:', error)
    throw error
  }
}
