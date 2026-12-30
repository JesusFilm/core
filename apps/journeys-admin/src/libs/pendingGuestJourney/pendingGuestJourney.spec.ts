import { User } from 'firebase/auth'

import {
  clearPendingGuestJourney,
  getPendingGuestJourney,
  setPendingGuestJourney,
  setPendingGuestToken
} from './pendingGuestJourney'

describe('pendingGuestJourney', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  describe('setPendingGuestJourney', () => {
    it('should store journey data in sessionStorage', () => {
      setPendingGuestJourney('journey-123', 'template-456')

      const stored = JSON.parse(
        sessionStorage.getItem('pendingGuestJourney') ?? '{}'
      )
      expect(stored).toEqual({
        journeyId: 'journey-123',
        originalTemplateId: 'template-456'
      })
    })

    it('should store null originalTemplateId', () => {
      setPendingGuestJourney('journey-123', null)

      const stored = JSON.parse(
        sessionStorage.getItem('pendingGuestJourney') ?? '{}'
      )
      expect(stored).toEqual({
        journeyId: 'journey-123',
        originalTemplateId: null
      })
    })
  })

  describe('setPendingGuestToken', () => {
    function firebaseUser(
      isAnonymous: boolean,
      getIdToken = vi.fn().mockResolvedValue('guest-token')
    ): User {
      return { isAnonymous, getIdToken } as unknown as User
    }

    it('should keep the token of a guest with a pending journey', async () => {
      setPendingGuestJourney('journey-123', 'template-456')

      await setPendingGuestToken(firebaseUser(true))

      expect(getPendingGuestJourney()).toEqual({
        journeyId: 'journey-123',
        originalTemplateId: 'template-456',
        guestToken: 'guest-token'
      })
    })

    it('should keep an earlier token when there is no guest any more', async () => {
      setPendingGuestJourney('journey-123', null)
      await setPendingGuestToken(firebaseUser(true))

      await setPendingGuestToken(null)

      expect(getPendingGuestJourney()?.guestToken).toBe('guest-token')
    })

    it('should not keep the token of a permanent account', async () => {
      setPendingGuestJourney('journey-123', null)

      await setPendingGuestToken(firebaseUser(false))

      expect(getPendingGuestJourney()?.guestToken).toBeUndefined()
    })

    it('should do nothing without a pending journey', async () => {
      await setPendingGuestToken(firebaseUser(true))

      expect(getPendingGuestJourney()).toBeNull()
    })

    it('should not throw when the token cannot be fetched', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      setPendingGuestJourney('journey-123', null)

      await setPendingGuestToken(
        firebaseUser(true, vi.fn().mockRejectedValue(new Error('offline')))
      )

      expect(getPendingGuestJourney()?.journeyId).toBe('journey-123')
    })
  })

  describe('getPendingGuestJourney', () => {
    it('should return null when no data is stored', () => {
      expect(getPendingGuestJourney()).toBeNull()
    })

    it('should return stored journey data', () => {
      sessionStorage.setItem(
        'pendingGuestJourney',
        JSON.stringify({
          journeyId: 'journey-123',
          originalTemplateId: 'template-456'
        })
      )

      expect(getPendingGuestJourney()).toEqual({
        journeyId: 'journey-123',
        originalTemplateId: 'template-456'
      })
    })
  })

  describe('clearPendingGuestJourney', () => {
    it('should remove stored journey data', () => {
      sessionStorage.setItem(
        'pendingGuestJourney',
        JSON.stringify({ journeyId: 'journey-123', originalTemplateId: null })
      )

      clearPendingGuestJourney()

      expect(sessionStorage.getItem('pendingGuestJourney')).toBeNull()
    })

    it('should not throw when no data is stored', () => {
      expect(() => clearPendingGuestJourney()).not.toThrow()
    })
  })
})
