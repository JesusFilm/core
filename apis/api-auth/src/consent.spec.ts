import { errors } from 'oidc-provider'
import { z } from 'zod'

import { ConsentFailure, calculateExpiry, consentFailure } from './consent'
import { IdentityIneligible } from './identity'

describe('consent duration', () => {
  it.each([
    ['day', '2028-01-31T12:30:00.000Z', '2028-02-01T12:30:00.000Z'],
    ['week', '2028-01-31T12:30:00.000Z', '2028-02-07T12:30:00.000Z'],
    ['month', '2028-01-31T12:30:00.000Z', '2028-02-29T12:30:00.000Z'],
    ['year', '2028-02-29T12:30:00.000Z', '2029-02-28T12:30:00.000Z'],
    ['month', '2027-12-31T12:30:00.000Z', '2028-01-31T12:30:00.000Z']
  ])(
    'calculates %s with UTC calendar clamping',
    (duration, start, expected) => {
      expect(calculateExpiry(new Date(start), duration).toISOString()).toBe(
        expected
      )
    }
  )

  it('rejects a duration outside the offered choices', () => {
    expect(() => calculateExpiry(new Date(), 'forever')).toThrow()
  })
})

describe('safe consent recovery outcomes', () => {
  it.each([
    [new Error('raw upstream secret'), 503, 'retry'],
    [new IdentityIneligible('raw identity'), 401, 'sign_in_required'],
    [
      new IdentityIneligible('raw identity', 'verification_required'),
      403,
      'verification_required'
    ],
    [
      new IdentityIneligible('raw identity', 'identity_refresh_required'),
      401,
      'identity_refresh_required'
    ],
    [new errors.SessionNotFound('raw session'), 410, 'interaction_invalid'],
    [new ConsentFailure(403), 403, 'interaction_invalid'],
    [
      new ConsentFailure(409, 'interaction_invalid'),
      409,
      'interaction_invalid'
    ],
    [new z.ZodError([]), 400, 'interaction_invalid']
  ])(
    'redacts failures and offers only the appropriate recovery',
    (error, status, recovery) => {
      expect(consentFailure(error)).toEqual({
        status,
        body: {
          error: status === 409 ? 'review_again' : 'request_denied',
          recovery
        }
      })
    }
  )
})
