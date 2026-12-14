import { calculateClassicScale } from './calculateClassicScale'

describe('calculateClassicScale', () => {
  it('scales the card to the height left between the toolbars', () => {
    // 844px phone: 844 - 56 (top toolbar) - 144 (bottom toolbars) = 644
    const scale = calculateClassicScale({ width: 390, height: 644 })

    expect(scale).toBeCloseTo((644 - 64) / 674)
  })

  it('scales to the width when the screen is narrow for its height', () => {
    const scale = calculateClassicScale({ width: 280, height: 900 })

    expect(scale).toBeCloseTo((280 - 48) / 324)
  })

  it('never scales the card above its natural size', () => {
    expect(calculateClassicScale({ width: 1200, height: 1200 })).toBe(1)
  })

  it('returns 0 when there is no room', () => {
    expect(calculateClassicScale({ width: 0, height: 0 })).toBe(0)
  })
})
