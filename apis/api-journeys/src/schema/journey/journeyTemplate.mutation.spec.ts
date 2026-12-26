import { vi } from 'vitest'

import { Prisma } from '@core/prisma/journeys/client'
import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { mockQueueAdd } from '../../../test/bullmqMock'
import { getClient } from '../../../test/client'
import {
  journeyWithAccess,
  journeyThemeUser as user
} from '../../../test/journeyThemeAccess'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'
import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'

import type { Journey } from './journey.acl'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))
vi.mock(
  '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
)

describe('journeyTemplate', () => {
  const client = getClient({ headers: { authorization: 'token' } })
  const document = graphql(`
    mutation JourneyTemplate($id: ID!, $input: JourneyTemplateInput!) {
      journeyTemplate(id: $id, input: $input) {
        id
        template
      }
    }
  `)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserFromPayload).mockReturnValue(user)
    prismaMock.userRole.findUnique.mockResolvedValue(null)
  })

  function asPublisher(): void {
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: user.id,
      roles: ['publisher']
    })
  }

  function setTemplate(journey: Journey, template?: boolean) {
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    return client({
      document,
      variables: { id: journey.id, input: { template } }
    })
  }

  function expectNoChanges(): void {
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(recalculateJourneyCustomizable).not.toHaveBeenCalled()
  }

  async function expectForbidden(journey: Journey): Promise<void> {
    const result = await setTemplate(journey, !journey.template)

    expect(result).toMatchObject({
      errors: [{ extensions: { code: 'FORBIDDEN' } }]
    })
    expectNoChanges()
  }

  it.each([false, true])(
    'rejects an unrelated guest when template is %s',
    async (template) => {
      vi.mocked(getUserFromPayload).mockReturnValue({ ...user, email: null })
      await expectForbidden({ ...journeyWithAccess(), template })
    }
  )

  it.each([
    ['an unrelated user', {}],
    ['a pending collaborator', { journeyRole: 'inviteRequested' }],
    ['an editor', { journeyRole: 'editor' }],
    ['a team member', { teamRole: 'member' }]
  ] as const)(
    'does not let %s convert a regular journey',
    async (_role, access) => {
      await expectForbidden(journeyWithAccess(access))
    }
  )

  it.each([false, true])(
    'denies publishers without local access when template is %s',
    async (template) => {
      asPublisher()
      await expectForbidden({ ...journeyWithAccess(), template })
    }
  )

  it.each([
    ['owner of a new copy', { journeyRole: 'owner' as const }],
    ['team manager', { teamRole: 'manager' as const }]
  ])('lets the %s create a local template', async (_role, access) => {
    const journey = journeyWithAccess(access)
    prismaMock.journey.update.mockResolvedValue({ ...journey, template: true })

    const result = await setTemplate(journey, true)

    expect(result).toMatchObject({
      data: { journeyTemplate: { id: journey.id, template: true } }
    })
    expect(prismaMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: journey.id,
          teamId: journey.teamId,
          template: false,
          deletedAt: null
        },
        data: { template: true }
      })
    )
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'create-template-site',
      expect.objectContaining({ templateId: journey.id }),
      expect.anything()
    )
    expect(recalculateJourneyCustomizable).toHaveBeenCalledWith(journey.id)
  })

  it.each([
    ['team member', { teamRole: 'member' as const }],
    ['journey editor', { journeyRole: 'editor' as const }]
  ])('lets a %s manage an existing local template', async (_role, access) => {
    const journey = { ...journeyWithAccess(access), template: true }
    prismaMock.journey.update.mockResolvedValue({ ...journey, template: false })

    const result = await setTemplate(journey, false)

    expect(result).toMatchObject({
      data: { journeyTemplate: { template: false } }
    })
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(recalculateJourneyCustomizable).toHaveBeenCalledWith(journey.id)
  })

  function globalJourney(journey: Journey): Journey {
    const teamId = 'jfp-team'
    return {
      ...journey,
      teamId,
      team: {
        ...journey.team,
        id: teamId,
        userTeams: journey.team.userTeams.map((membership) => ({
          ...membership,
          teamId
        }))
      }
    }
  }

  it.each([
    [
      'their global copy',
      globalJourney(journeyWithAccess({ journeyRole: 'owner' }))
    ],
    ['a local journey they edit', journeyWithAccess({ journeyRole: 'editor' })],
    ['a journey in their team', journeyWithAccess({ teamRole: 'member' })]
  ] as const)('lets publishers convert %s', async (_role, journey) => {
    asPublisher()
    prismaMock.journey.update.mockResolvedValue({ ...journey, template: true })

    const result = await setTemplate(journey, true)

    expect(result).toMatchObject({
      data: { journeyTemplate: { template: true } }
    })
    expect(mockQueueAdd).toHaveBeenCalledOnce()
  })

  it('preserves publisher access to existing global templates', async () => {
    asPublisher()
    const journey = globalJourney({ ...journeyWithAccess(), template: true })
    prismaMock.journey.update.mockResolvedValue({ ...journey, template: false })

    const result = await setTemplate(journey, false)

    expect(result).toMatchObject({
      data: { journeyTemplate: { template: false } }
    })
    expect(mockQueueAdd).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'requires publisher access on the global team when template is %s',
    async (template) => {
      const journey = globalJourney(journeyWithAccess({ teamRole: 'manager' }))
      await expectForbidden({ ...journey, template })
    }
  )

  it('leaves the status unchanged when an editor omits the flag', async () => {
    const journey = {
      ...journeyWithAccess({ journeyRole: 'editor' }),
      template: true
    }
    prismaMock.journey.update.mockResolvedValue(journey)

    const result = await setTemplate(journey)

    expect(result).toMatchObject({
      data: { journeyTemplate: { template: true } }
    })
    expect(prismaMock.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { template: undefined } })
    )
    expect(mockQueueAdd).not.toHaveBeenCalled()
  })

  it('excludes deleted journeys from the permission check', async () => {
    prismaMock.journey.findUnique.mockResolvedValue(null)
    const result = await client({
      document,
      variables: { id: 'missing', input: { template: true } }
    })

    expect(result).toMatchObject({
      errors: [{ extensions: { code: 'NOT_FOUND' } }]
    })
    expect(prismaMock.journey.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'missing', deletedAt: null }
      })
    )
    expectNoChanges()
  })

  it('asks the caller to reload when the checked journey has changed', async () => {
    prismaMock.journey.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('record not found', {
        code: 'P2025',
        clientVersion: '7.0.0'
      })
    )
    const result = await setTemplate(
      journeyWithAccess({ journeyRole: 'owner' }),
      true
    )

    expect(result).toMatchObject({
      errors: [
        {
          message: 'Journey changed. Reload the journey and try again.',
          extensions: { code: 'CONFLICT' }
        }
      ]
    })
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(recalculateJourneyCustomizable).not.toHaveBeenCalled()
  })

  it('propagates other write failures without starting background work', async () => {
    prismaMock.journey.update.mockRejectedValue(new Error('write failed'))
    const result = await setTemplate(
      journeyWithAccess({ journeyRole: 'owner' }),
      true
    )

    expect(result).toMatchObject({ errors: [{ message: 'write failed' }] })
    expect(prismaMock.journey.update).toHaveBeenCalledOnce()
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(recalculateJourneyCustomizable).not.toHaveBeenCalled()
  })
})
