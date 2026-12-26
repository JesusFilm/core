import { journeyWithAcl } from '../../../test/journeyWithAcl'
import { prismaMock } from '../../../test/prismaMock'
import { createAiStarterJourney } from '../../lib/createAiStarterJourney'
import type { AuthenticatedContext } from '../authScopes'
import { builder } from '../builder'

import './journeyCreate.mutation'
import './journeyDuplicate.mutation'

vi.mock('../builder', async () => {
  const { fieldBuilderMock } = await vi.importActual<
    typeof import('@core/yoga/fieldBuilder.mock')
  >('@core/yoga/fieldBuilder.mock')
  return { builder: fieldBuilderMock() }
})
vi.mock('./journey', () => ({ JourneyRef: 'Journey' }))
vi.mock('./inputs', () => ({ JourneyCreateInput: 'JourneyCreateInput' }))
vi.mock('uuid', () => ({ v4: () => 'new-journey' }))
vi.mock('../../lib/createAiStarterJourney', () => ({
  createAiStarterJourney: vi.fn()
}))

const { resolve } = builder as unknown as ReturnType<
  typeof import('@core/yoga/fieldBuilder.mock').fieldBuilderMock
>
const context: AuthenticatedContext = {
  type: 'authenticated',
  user: {
    id: 'userId',
    firstName: 'Editor',
    email: 'editor@example.com',
    emailVerified: true
  },
  currentRoles: []
}
type CreateArgs = {
  input: { id?: string; title: string; languageId: string; aiStarter?: boolean }
  teamId: string
}
const create = resolve<
  [object, null, CreateArgs, AuthenticatedContext],
  Promise<unknown>
>('journeyCreate')
const duplicate = resolve<
  [
    object,
    null,
    {
      id: string
      teamId: string
      duplicateAsDraft?: boolean
      forceNonTemplate?: boolean
    },
    AuthenticatedContext
  ],
  Promise<unknown>
>('journeyDuplicate')

describe('isolated journey creation decisions', () => {
  beforeEach(() => vi.mocked(createAiStarterJourney).mockReset())

  it('publishes ordinary creation without enabling AI editing', async () => {
    const journey = journeyWithAcl()
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue(journey)

    await create(
      {},
      null,
      { input: { title: 'Embed', languageId: '529' }, teamId: 'teamId' },
      context
    )

    const data = prismaMock.journey.create.mock.calls[0][0].data
    expect(data).toMatchObject({
      status: 'published',
      slug: 'embed-new-journey'
    })
    expect(data).not.toHaveProperty('aiEditingEnabled')
    expect(createAiStarterJourney).not.toHaveBeenCalled()
  })

  it('routes a starter attempt to its owner inside the transaction', async () => {
    const journey = journeyWithAcl()
    vi.mocked(createAiStarterJourney).mockResolvedValue(journey)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue(journey)
    await create(
      {},
      null,
      {
        input: {
          id: 'attempt',
          title: 'Starter',
          languageId: '529',
          aiStarter: true
        },
        teamId: 'teamId'
      },
      context
    )
    expect(createAiStarterJourney).toHaveBeenCalledWith(
      prismaMock,
      'attempt',
      'teamId',
      context
    )
    expect(prismaMock.journey.create).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'resets inherited AI state when duplicating as draft=%s',
    async (duplicateAsDraft) => {
      const original = {
        ...journeyWithAcl({
          title: 'Embed',
          aiEditingEnabled: true,
          aiEditingGeneration: 23n
        }),
        journeyCustomizationFields: [],
        journeyTags: [],
        journeyTheme: null,
        chatButtons: []
      }
      const created = journeyWithAcl({ id: 'new-journey' })
      prismaMock.journey.findUnique
        .mockResolvedValueOnce(original)
        .mockResolvedValueOnce(created)
      prismaMock.journey.findUniqueOrThrow.mockResolvedValue(created)
      prismaMock.journey.findMany.mockResolvedValue([])
      prismaMock.block.findMany.mockResolvedValue([])

      await duplicate(
        {},
        null,
        { id: original.id, teamId: original.teamId, duplicateAsDraft },
        context
      )

      expect(prismaMock.journey.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          aiEditingEnabled: false,
          aiEditingGeneration: 0n,
          slug: 'embed-new-journey',
          status: duplicateAsDraft ? 'draft' : 'published'
        })
      })
    }
  )
})
