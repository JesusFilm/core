import { prismaMock } from '../../../test/prismaMock'

import { bumpVideoAndAncestorsUpdatedAt } from './bumpVideoUpdatedAt'

describe('bumpVideoAndAncestorsUpdatedAt', () => {
  it('returns the ids it bumped', async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'child' }, { id: 'parent' }])

    await expect(bumpVideoAndAncestorsUpdatedAt(['child'])).resolves.toEqual([
      'child',
      'parent'
    ])
    expect(prismaMock.$queryRaw).toHaveBeenCalledWith(expect.anything(), [
      'child'
    ])
  })

  it('does not query when there is nothing to bump', async () => {
    await expect(bumpVideoAndAncestorsUpdatedAt([])).resolves.toEqual([])
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled()
  })
})
