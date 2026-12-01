import type OidcProvider from 'oidc-provider'
import { errors } from 'oidc-provider'
import { z } from 'zod'

import {
  ConsentFailure,
  agentGrantScope,
  consentFailure,
  calculateExpiry,
  createAgentGrant,
  requestedAccessMode
} from './consent'
import { IdentityIneligible } from './identity'

describe('agent scope approval', () => {
  it('accounts for View only in both consent namespaces', async () => {
    const grant = {
      addResourceScope: vi.fn(),
      rejectResourceScope: vi.fn(),
      addOIDCScope: vi.fn(),
      rejectOIDCScope: vi.fn(),
      save: vi.fn().mockResolvedValue('approved-grant')
    }
    const Grant = vi.fn(function () {
      return grant
    })
    const provider = { Grant } as unknown as OidcProvider

    await expect(
      createAgentGrant(
        provider,
        'https://mcp.example/mcp',
        'owner',
        'client',
        'view',
        'journeys:read journeys:edit offline_access'
      )
    ).resolves.toBe('approved-grant')

    expect(Grant).toHaveBeenCalledWith({
      accountId: 'owner',
      clientId: 'client'
    })
    expect(grant.addResourceScope).toHaveBeenCalledWith(
      'https://mcp.example/mcp',
      'journeys:read'
    )
    expect(grant.rejectResourceScope).toHaveBeenCalledWith(
      'https://mcp.example/mcp',
      'journeys:edit'
    )
    expect(grant.addOIDCScope).toHaveBeenCalledWith(
      'journeys:read offline_access'
    )
    expect(grant.rejectOIDCScope).toHaveBeenCalledWith('journeys:edit')
    expect(grant.save).toHaveBeenCalledTimes(1)
  })

  it('does not gain editing or offline access from the selected mode', async () => {
    const grant = {
      addResourceScope: vi.fn(),
      rejectResourceScope: vi.fn(),
      addOIDCScope: vi.fn(),
      rejectOIDCScope: vi.fn(),
      save: vi.fn().mockResolvedValue('read-grant')
    }
    const provider = {
      Grant: vi.fn(function () {
        return grant
      })
    } as unknown as OidcProvider
    await createAgentGrant(
      provider,
      'https://mcp.example/mcp',
      'owner',
      'client',
      'edit',
      'journeys:read'
    )
    expect(grant.addResourceScope).toHaveBeenCalledWith(
      'https://mcp.example/mcp',
      'journeys:read'
    )
    expect(grant.addOIDCScope).toHaveBeenCalledWith('journeys:read')
    expect(grant.rejectResourceScope).not.toHaveBeenCalled()
    expect(grant.rejectOIDCScope).not.toHaveBeenCalled()
  })
})

describe('requested and renewed scope restrictions', () => {
  it.each([
    ['edit', 'journeys:read', 'view'],
    ['edit', 'journeys:read journeys:edit', 'edit'],
    ['view', 'journeys:read journeys:edit', 'view'],
    ['edit', '', 'view']
  ] as const)('limits %s selection to %s', (mode, scope, expected) => {
    expect(requestedAccessMode(mode, scope)).toBe(expected)
  })

  it.each(['view', 'edit'] as const)(
    'preserves both namespaces for %s on renewal',
    async (mode) => {
      const audience = 'https://mcp.example/mcp'
      const calls = {
        addResourceScope: vi.fn(),
        rejectResourceScope: vi.fn(),
        addOIDCScope: vi.fn(),
        rejectOIDCScope: vi.fn(),
        save: vi.fn().mockResolvedValue('renewed')
      }
      const provider = {
        Grant: vi.fn(function () {
          return calls
        })
      } as unknown as OidcProvider
      const scope = agentGrantScope(
        {
          openid: { scope: 'journeys:read offline_access' },
          resources: { [audience]: 'journeys:read' },
          rejected: {
            openid: { scope: 'journeys:edit' },
            resources: { [audience]: 'journeys:edit' }
          }
        },
        audience
      )
      await createAgentGrant(provider, audience, 'owner', 'client', mode, scope)
      expect(calls.addResourceScope).toHaveBeenCalledWith(
        audience,
        mode === 'view' ? 'journeys:read' : 'journeys:read journeys:edit'
      )
      expect(calls.addOIDCScope).toHaveBeenCalledWith(
        mode === 'view'
          ? 'journeys:read offline_access'
          : 'journeys:read offline_access journeys:edit'
      )
      if (mode === 'view') {
        expect(calls.rejectOIDCScope).toHaveBeenCalledWith('journeys:edit')
        expect(calls.rejectResourceScope).toHaveBeenCalledWith(
          audience,
          'journeys:edit'
        )
      }
      expect(calls.save).toHaveBeenCalledTimes(1)
    }
  )

  it('retains a read-only request without adding offline access on renewal', () => {
    expect(
      agentGrantScope(
        {
          openid: { scope: 'journeys:read' },
          resources: {
            'https://mcp.example/mcp': 'journeys:read',
            'https://other.example/mcp': 'journeys:edit'
          }
        },
        'https://mcp.example/mcp'
      )
    ).toBe('journeys:read')
  })

  it('refuses arbitrary scope before persisting a grant', async () => {
    const Grant = vi.fn()
    await expect(
      createAgentGrant(
        { Grant } as unknown as OidcProvider,
        'https://mcp.example/mcp',
        'owner',
        'client',
        'edit',
        'journeys:read arbitrary'
      )
    ).rejects.toThrow('Unsupported scope')
    expect(Grant).not.toHaveBeenCalled()
  })
})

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
