import { CombinedGraphQLErrors } from '@apollo/client'

/** The server's own message for a GraphQL error, otherwise `fallback`. */
export function getErrorMessage(error: unknown, fallback: string): string {
  if (!CombinedGraphQLErrors.is(error)) return fallback

  return error.errors[0]?.message || fallback
}
