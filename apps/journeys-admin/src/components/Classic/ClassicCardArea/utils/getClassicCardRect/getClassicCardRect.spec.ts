import { getClassicCardRect } from './getClassicCardRect'

describe('getClassicCardRect', () => {
  it('centres the scaled card in the area', () => {
    // 844px phone: 644px between the top toolbar and the bottom toolbars
    const rect = getClassicCardRect({ width: 390, height: 644 })
    const scale = (644 - 64) / 674

    expect(rect?.top).toBeCloseTo(32)
    expect(rect?.bottom).toBeCloseTo(644 - 32)
    expect(rect?.left).toBeCloseTo((390 - 324 * scale) / 2)
    expect(rect?.right).toBeCloseTo((390 + 324 * scale) / 2)
  })

  it('returns undefined before the area is measured', () => {
    expect(getClassicCardRect({ width: 0, height: 0 })).toBeUndefined()
  })
})
