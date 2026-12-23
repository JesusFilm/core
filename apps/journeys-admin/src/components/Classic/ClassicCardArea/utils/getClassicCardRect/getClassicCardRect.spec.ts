import { getClassicCardRect } from './getClassicCardRect'

describe('getClassicCardRect', () => {
  it('centres the scaled card in the area', () => {
    // 844px phone: 644px between the top toolbar and the bottom toolbars.
    // The width limits the card: 72px is kept on each side.
    const rect = getClassicCardRect({ width: 390, height: 644 })
    const cardHeight = (674 * (390 - 144)) / 324

    expect(rect?.left).toBeCloseTo(72)
    expect(rect?.right).toBeCloseTo(390 - 72)
    expect(rect?.top).toBeCloseTo((644 - cardHeight) / 2)
    expect(rect?.bottom).toBeCloseTo((644 + cardHeight) / 2)
  })

  it('returns undefined before the area is measured', () => {
    expect(getClassicCardRect({ width: 0, height: 0 })).toBeUndefined()
  })
})
