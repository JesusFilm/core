import { CombinedGraphQLErrors } from '@apollo/client'

export function getErrorMessage(error: unknown, fallback: string): string {
  if (!CombinedGraphQLErrors.is(error)) return fallback

  const [firstError] = error.errors
  if (firstError?.extensions?.code !== 'BAD_USER_INPUT') return fallback

  return firstError.message || fallback
}
