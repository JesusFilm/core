import { CombinedGraphQLErrors } from '@apollo/client'

import { getErrorMessage } from './getErrorMessage'

describe('getErrorMessage', () => {
  it('returns the server message of a GraphQL error', () => {
    const error = new CombinedGraphQLErrors({
      errors: [{ message: 'server says no' }]
    })

    expect(getErrorMessage(error, 'fallback')).toBe('server says no')
  })

  it('returns the fallback for other errors', () => {
    expect(getErrorMessage(new Error('network'), 'fallback')).toBe('fallback')
  })
})
