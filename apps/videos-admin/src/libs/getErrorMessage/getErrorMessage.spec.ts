import { CombinedGraphQLErrors } from '@apollo/client'

import { getErrorMessage } from './getErrorMessage'

describe('getErrorMessage', () => {
  it('returns the server message of a BAD_USER_INPUT error', () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        { message: 'server says no', extensions: { code: 'BAD_USER_INPUT' } }
      ]
    })

    expect(getErrorMessage(error, 'fallback')).toBe('server says no')
  })

  it('returns the fallback for other GraphQL errors', () => {
    const error = new CombinedGraphQLErrors({
      errors: [{ message: 'Unexpected error.' }]
    })

    expect(getErrorMessage(error, 'fallback')).toBe('fallback')
  })

  it('returns the fallback for non-GraphQL errors', () => {
    expect(getErrorMessage(new Error('network'), 'fallback')).toBe('fallback')
  })
})
