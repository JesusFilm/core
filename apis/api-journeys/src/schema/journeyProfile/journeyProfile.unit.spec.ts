import { prismaMock } from '../../../test/prismaMock'
import type { AuthenticatedContext } from '../authScopes'
import { builder } from '../builder'

import './getJourneyProfile.query'
import './journeyProfileUpdate.mutation'

vi.mock('../builder', async () => {
  const { fieldBuilderMock } = await vi.importActual<
    typeof import('@core/yoga/fieldBuilder.mock')
  >('@core/yoga/fieldBuilder.mock')
  return { builder: fieldBuilderMock() }
})
vi.mock('./journeyProfile', () => ({ JourneyProfileRef: 'JourneyProfile' }))
vi.mock('./inputs', () => ({
  JourneyProfileUpdateInput: 'JourneyProfileUpdateInput'
}))

const { resolve } = builder as unknown as ReturnType<
  typeof import('@core/yoga/fieldBuilder.mock').fieldBuilderMock
>
const context: AuthenticatedContext = {
  type: 'authenticated',
  user: { id: 'current-account', firstName: 'Editor', emailVerified: true },
  currentRoles: []
}
const read = resolve<
  [object, null, object, AuthenticatedContext],
  Promise<unknown>
>('getJourneyProfile')
const update = resolve<
  [
    object,
    null,
    { input: { aiSetupBannerDismissed: boolean } },
    AuthenticatedContext
  ],
  Promise<unknown>
>('journeyProfileUpdate')

describe('isolated account banner preference', () => {
  it.each([null, true])(
    'reads the session account dismissal %s',
    async (dismissed) => {
      const profile = {
        id: 'profile',
        userId: context.user.id,
        aiSetupBannerDismissed: dismissed
      }
      prismaMock.journeyProfile.findUnique.mockResolvedValue(profile as never)
      await expect(
        read({ select: { aiSetupBannerDismissed: true } }, null, {}, context)
      ).resolves.toEqual(profile)
      expect(prismaMock.journeyProfile.findUnique).toHaveBeenCalledWith({
        select: { aiSetupBannerDismissed: true },
        where: { userId: context.user.id }
      })
    }
  )

  it('preserves a missing profile without making one', async () => {
    prismaMock.journeyProfile.findUnique.mockResolvedValue(null)
    await expect(read({}, null, {}, context)).resolves.toBeNull()
    await expect(
      update({}, null, { input: { aiSetupBannerDismissed: true } }, context)
    ).rejects.toThrow('JourneyProfile not found')
    expect(prismaMock.journeyProfile.update).not.toHaveBeenCalled()
  })

  it('updates only the profile looked up for the current account', async () => {
    prismaMock.journeyProfile.findUnique.mockResolvedValue({
      id: 'owned-profile'
    } as never)
    await update({}, null, { input: { aiSetupBannerDismissed: true } }, context)
    expect(prismaMock.journeyProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: context.user.id }
    })
    expect(prismaMock.journeyProfile.update).toHaveBeenCalledWith({
      where: { id: 'owned-profile' },
      data: { aiSetupBannerDismissed: true }
    })
  })
})
