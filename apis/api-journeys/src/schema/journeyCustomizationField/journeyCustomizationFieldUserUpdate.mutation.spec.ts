import { ExecutionResult } from 'graphql'
import { vi } from 'vitest'

import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { journeyWithAcl } from '../../../test/journeyWithAcl'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'

vi.mock('@core/yoga/firebaseClient', () => ({
  getUserFromPayload: vi.fn()
}))

describe('journeyCustomizationFieldUserUpdate', () => {
  const user = { id: 'userId', firstName: 'Test', emailVerified: true }
  const client = getClient({ headers: { authorization: 'token' } })
  const document = graphql(`
    mutation JourneyCustomizationFieldUserUpdate(
      $journeyId: ID!
      $input: [JourneyCustomizationFieldInput!]!
    ) {
      journeyCustomizationFieldUserUpdate(
        journeyId: $journeyId
        input: $input
      ) {
        id
        value
      }
    }
  `)
  const journey = {
    ...journeyWithAcl(),
    journeyCustomizationFields: [{ id: 'field1' }, { id: 'field2' }]
  }
  const input = [
    { id: 'field1', key: 'name', value: 'Alex' },
    { id: 'field2', key: 'city', value: null }
  ]

  async function updateFields(fields = input): Promise<ExecutionResult> {
    return (await client({
      document,
      variables: { journeyId: journey.id, input: fields }
    })) as ExecutionResult
  }

  beforeEach(() => {
    vi.mocked(getUserFromPayload).mockReturnValue(user)
    prismaMock.userRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: user.id,
      roles: []
    })
    prismaMock.journey.findUnique.mockResolvedValue(journey)
    prismaMock.$transaction.mockImplementation(async (callback) => {
      if (typeof callback !== 'function')
        throw new Error('expected interactive transaction')
      return await callback(prismaMock)
    })
  })

  it('updates and clears fields belonging to the managed journey', async () => {
    const fields = input.map((field) => ({
      ...field,
      journeyId: journey.id,
      defaultValue: null
    }))
    prismaMock.journeyCustomizationField.findMany.mockResolvedValue(fields)

    const result = await updateFields()

    expect(result).toEqual({
      data: {
        journeyCustomizationFieldUserUpdate: input.map(({ id, value }) => ({
          id,
          value
        }))
      }
    })
    expect(prismaMock.journeyCustomizationField.update).toHaveBeenCalledTimes(2)
    for (const { id, value } of input) {
      expect(prismaMock.journeyCustomizationField.update).toHaveBeenCalledWith({
        where: { id, journeyId: journey.id },
        data: { value }
      })
    }
    expect(prismaMock.journeyCustomizationField.findMany).toHaveBeenCalledWith({
      where: { journeyId: journey.id }
    })
  })

  it('rejects the entire batch when a field is outside the journey', async () => {
    const result = await updateFields([
      input[0],
      { ...input[1], id: 'unrelated' }
    ])

    expect(result.errors?.[0].extensions.code).toBe('FORBIDDEN')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expect(prismaMock.journeyCustomizationField.update).not.toHaveBeenCalled()
  })

  it('excludes deleted journeys from the lookup', async () => {
    prismaMock.journey.findUnique.mockResolvedValueOnce(null)

    const result = await updateFields()

    expect(prismaMock.journey.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: journey.id, deletedAt: null } })
    )
    expect(result.errors?.[0].extensions.code).toBe('NOT_FOUND')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('still requires permission to manage the journey', async () => {
    vi.mocked(getUserFromPayload).mockReturnValue({ ...user, id: 'otherUser' })

    const result = await updateFields()

    expect(result.errors?.[0].extensions.code).toBe('FORBIDDEN')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })
})
