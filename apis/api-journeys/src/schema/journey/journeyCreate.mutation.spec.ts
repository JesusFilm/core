import type { ExecutionResult } from 'graphql'

import {
  type JourneyStatus,
  type PrismaClient,
  UserTeamRole
} from '@core/prisma/journeys/client'
import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({ getUserFromPayload: vi.fn() }))
const JOURNEY_CREATE = graphql(`
  mutation JourneyCreate($input: JourneyCreateInput!, $teamId: ID!) {
    journeyCreate(input: $input, teamId: $teamId) {
      id
    }
  }
`)
const id = '78738afe-ed11-4af7-9a14-31b8b67aed89'
const mockUser = {
  id: 'userId',
  email: 'test@example.com' as string | null,
  emailVerified: true,
  firstName: 'Test',
  lastName: 'User',
  imageUrl: null,
  roles: []
}
const created = () => ({
  id,
  teamId: 'teamId',
  title: 'Untitled Journey',
  slug: 'untitled-journey-' + id,
  status: 'draft' as JourneyStatus,
  aiEditingEnabled: false,
  template: false,
  templateSite: false,
  archivedAt: null,
  trashedAt: null,
  deletedAt: null,
  userJourneys: [{ userId: 'userId', role: 'owner' }],
  team: {
    id: 'teamId',
    userTeams: [
      { userId: 'userId', teamId: 'teamId', role: UserTeamRole.manager }
    ]
  }
})
const authClient = getClient({
  headers: { authorization: 'token' },
  context: { currentUser: mockUser }
})
async function create(
  input: {
    id?: string
    title: string
    languageId: string
    aiStarter?: boolean
  },
  teamId = 'teamId'
) {
  return (await authClient({
    document: JOURNEY_CREATE,
    variables: { input, teamId }
  })) as ExecutionResult<{ journeyCreate: { id: string } }>
}
const starterInput = {
  id,
  title: 'Finding hope in a difficult week',
  languageId: '529',
  aiStarter: true
}

describe('journeyCreate', () => {
  beforeEach(() => {
    Object.assign(mockUser, { email: 'test@example.com', emailVerified: true })
    vi.mocked(getUserFromPayload).mockReturnValue(mockUser)
    prismaMock.$transaction.mockImplementation(async (callback) =>
      (callback as (tx: PrismaClient) => Promise<unknown>)(prismaMock)
    )
    prismaMock.journey.findUnique.mockResolvedValue(created() as never)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue(created() as never)
  })

  it('suffixes a reserved slug with the journey id', async () => {
    const result = await create({
      id: 'journeyId',
      title: 'Campaign',
      languageId: '529'
    })
    expect(result.errors).toBeUndefined()
    expect(prismaMock.journey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ slug: 'campaign-journeyid' })
    })
  })

  it('preserves ordinary Add Journey publication and leaves AI editing off', async () => {
    expect(
      (await create({ id, title: 'Untitled Journey', languageId: '529' }))
        .errors
    ).toBeUndefined()
    const data = prismaMock.journey.create.mock.calls[0][0]?.data
    expect(data).toMatchObject({
      status: 'published',
      publishedAt: expect.any(Date),
      firstPublishedAt: expect.any(Date)
    })
    expect(data).not.toHaveProperty('aiEditingEnabled')
    expect(prismaMock.block.createMany).not.toHaveBeenCalled()
  })

  function newStarter() {
    const draft = created()
    const published = { ...draft, status: 'published', aiEditingEnabled: true }
    prismaMock.journey.findUnique.mockResolvedValueOnce(null)
    prismaMock.journey.findUniqueOrThrow
      .mockResolvedValueOnce(draft as never)
      .mockResolvedValue(published as never)
    prismaMock.journey.update.mockResolvedValue(published as never)
    return { draft, published }
  }

  it('seeds the standard Add Journey opening card before publishing the authorized AI-enabled starter', async () => {
    newStarter()
    const result = await create(starterInput)
    expect(result.errors).toBeUndefined()
    expect(result.data?.journeyCreate.id).toBe(id)
    expect(prismaMock.journey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: 'Untitled Journey',
        slug: `untitled-journey-${id}`,
        description:
          'Use journey description for notes about the audience, topic, traffic source, etc. Only you and other editors can see it.',
        status: 'draft',
        languageId: '529',
        themeMode: 'dark',
        userJourneys: { create: { userId: 'userId', role: 'owner' } },
        team: { connect: { id: 'teamId' } }
      })
    })
    const blocks = prismaMock.block.createMany.mock.calls[0][0]?.data
    expect(blocks).toEqual([
      expect.objectContaining({
        typename: 'StepBlock',
        journeyId: id,
        parentOrder: 0
      }),
      expect.objectContaining({
        typename: 'CardBlock',
        journeyId: id,
        parentOrder: 0,
        themeMode: 'dark',
        coverBlockId: expect.any(String)
      }),
      expect.objectContaining({
        typename: 'ImageBlock',
        journeyId: id,
        parentOrder: null,
        src: 'https://images.unsplash.com/photo-1524414287096-c7fb74ab3ba0?w=854&q=50',
        alt: 'two hot air balloons in the sky',
        blurhash: 'LgFiG+59PC=s|AE3XT$gnjngs7Ne'
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        variant: 'h3',
        parentOrder: 0,
        content: 'The Journey Is On'
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        variant: 'body1',
        parentOrder: 1,
        content: '"Go, and lead the people on their way..."'
      }),
      expect.objectContaining({
        typename: 'TypographyBlock',
        variant: 'caption',
        parentOrder: 2,
        content: 'Deuteronomy 10:11'
      })
    ])
    const [step, card, image, ...typography] = Array.isArray(blocks)
      ? blocks
      : []
    expect(card?.parentBlockId).toBe(step?.id)
    expect(card?.coverBlockId).toBe(image?.id)
    for (const block of [image, ...typography]) {
      expect(block?.journeyId).toBe(id)
      expect(block?.parentBlockId).toBe(card?.id)
    }
    expect(prismaMock.journey.update).toHaveBeenCalledWith({
      where: { id },
      data: {
        status: 'published',
        aiEditingEnabled: true,
        publishedAt: expect.any(Date),
        firstPublishedAt: expect.any(Date)
      },
      include: expect.any(Object)
    })
    expect(
      prismaMock.block.createMany.mock.invocationCallOrder[0]
    ).toBeLessThan(prismaMock.journey.update.mock.invocationCallOrder[0])
  })

  it('recovers an already published starter for the same attempt without reseeding', async () => {
    const published = {
      ...created(),
      title: 'Finding hope in a difficult week',
      slug: 'finding-hope-in-a-difficult-week-' + id,
      status: 'published',
      aiEditingEnabled: true
    }
    prismaMock.journey.findUnique.mockResolvedValue(published as never)
    prismaMock.journey.findUniqueOrThrow.mockResolvedValue(published as never)
    expect((await create(starterInput)).errors).toBeUndefined()
    expect(prismaMock.journey.create).not.toHaveBeenCalled()
    expect(prismaMock.block.createMany).not.toHaveBeenCalled()
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
    expect(prismaMock.$executeRaw).toHaveBeenCalled()
  })

  it('returns one journey when a successful creation is retried with the same attempt ID', async () => {
    const { published } = newStarter()
    const first = await create(starterInput)
    prismaMock.journey.findUnique.mockResolvedValue(published as never)
    const recovered = await create(starterInput)
    expect(first.errors).toBeUndefined()
    expect(recovered.errors).toBeUndefined()
    expect(first.data?.journeyCreate.id).toBe(id)
    expect(recovered.data).toEqual(first.data)
    expect(prismaMock.journey.create).toHaveBeenCalledOnce()
    expect(prismaMock.block.createMany).toHaveBeenCalledOnce()
    expect(prismaMock.journey.update).toHaveBeenCalledOnce()
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2)
    expect(prismaMock.$executeRaw.mock.calls[0]).toEqual(
      prismaMock.$executeRaw.mock.calls[1]
    )
  })

  it.each(['missing', 'invalid'])(
    'requires a stable UUID attempt ID: %s',
    async (failure) => {
      const input = {
        ...starterInput,
        id: failure === 'missing' ? undefined : 'invalid'
      }
      expect((await create(input)).errors?.[0].extensions?.code).toBe(
        'BAD_USER_INPUT'
      )
      expect(prismaMock.journey.create).not.toHaveBeenCalled()
    }
  )

  it.each(['anonymous', 'unverified'])(
    'requires AI editing authority for %s accounts',
    async (failure) => {
      if (failure === 'anonymous') mockUser.email = null
      else mockUser.emailVerified = false
      expect((await create(starterInput)).errors?.[0].extensions?.code).toBe(
        'FORBIDDEN'
      )
      expect(prismaMock.journey.create).not.toHaveBeenCalled()
    }
  )

  it('rejects a caller who cannot create in the team, even if they own the proposed journey', async () => {
    const { draft } = newStarter()
    draft.team.userTeams = []
    prismaMock.journey.findUniqueOrThrow
      .mockReset()
      .mockResolvedValue(draft as never)
    expect((await create(starterInput)).errors?.[0].extensions?.code).toBe(
      'FORBIDDEN'
    )
    expect(prismaMock.block.createMany).not.toHaveBeenCalled()
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('rejects a caller without publish authority when recovering a starter', async () => {
    const member = {
      ...created(),
      status: 'published',
      aiEditingEnabled: true,
      userJourneys: [],
      team: {
        id: 'teamId',
        userTeams: [
          { userId: 'userId', teamId: 'teamId', role: UserTeamRole.member }
        ]
      }
    }
    prismaMock.journey.findUnique.mockResolvedValue(member as never)
    expect((await create(starterInput)).errors?.[0].extensions?.code).toBe(
      'FORBIDDEN'
    )
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('rejects recovery by a different team or account', async () => {
    const published = {
      ...created(),
      status: 'published',
      aiEditingEnabled: true
    }
    prismaMock.journey.findUnique.mockResolvedValue(published as never)
    expect(
      (await create(starterInput, 'other-team')).errors?.[0].extensions?.code
    ).toBe('FORBIDDEN')
    prismaMock.journey.findUnique.mockResolvedValue({
      ...published,
      userJourneys: [{ userId: 'other', role: 'owner' }]
    } as never)
    expect((await create(starterInput)).errors?.[0].extensions?.code).toBe(
      'FORBIDDEN'
    )
  })

  it.each([
    { status: 'draft', aiEditingEnabled: true },
    { status: 'published', aiEditingEnabled: false }
  ])(
    'does not confirm an unfinished or opted-out existing result: %j',
    async (state) => {
      prismaMock.journey.findUnique.mockResolvedValue({
        ...created(),
        ...state
      } as never)
      expect((await create(starterInput)).errors?.[0].extensions?.code).toBe(
        'CONFLICT'
      )
      expect(prismaMock.journey.update).not.toHaveBeenCalled()
    }
  )

  it('does not publish when seeding the opening card fails', async () => {
    newStarter()
    prismaMock.block.createMany.mockRejectedValue(new Error('seed failed'))
    expect((await create(starterInput)).errors).toBeDefined()
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })
})
