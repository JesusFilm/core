import { getClassicDropIndex } from './getClassicDropIndex'

describe('getClassicDropIndex', () => {
  const centres = [100, 200, 300]

  it('stays in place for a small drag', () => {
    expect(getClassicDropIndex(centres, 1, 0)).toBe(1)
    expect(getClassicDropIndex(centres, 1, 49)).toBe(1)
    expect(getClassicDropIndex(centres, 1, -49)).toBe(1)
  })

  it('takes the place of the block whose middle is nearest', () => {
    expect(getClassicDropIndex(centres, 1, 60)).toBe(2)
    expect(getClassicDropIndex(centres, 1, -60)).toBe(0)
    expect(getClassicDropIndex(centres, 0, 160)).toBe(2)
  })

  it('stops at the first and last block', () => {
    expect(getClassicDropIndex(centres, 0, -500)).toBe(0)
    expect(getClassicDropIndex(centres, 0, 500)).toBe(2)
  })

  it('stays in place when the dragged block is not in the list', () => {
    expect(getClassicDropIndex(centres, -1, 500)).toBe(-1)
  })
})
