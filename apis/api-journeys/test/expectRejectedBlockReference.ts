import { prismaMock } from './prismaMock'

export function expectRejectedBlockReference(
  result: unknown,
  id: string,
  journeyId: string
): void {
  expect(result).toMatchObject({
    errors: [{ extensions: { code: 'BAD_USER_INPUT' } }]
  })
  expect(prismaMock.block.findFirst.mock.lastCall?.[0]).toEqual({
    where: { id, journeyId, deletedAt: null }
  })
  expect(prismaMock.$transaction.mock.calls).toHaveLength(0)
}
