import { calculateClassicScale } from './calculateClassicScale'

describe('calculateClassicScale', () => {
  it('scales the card to the height left between the toolbars', () => {
    // a short screen, such as a phone browser with its bars showing
    const scale = calculateClassicScale({ width: 390, height: 400 })

    expect(scale).toBeCloseTo((400 - 64) / 674)
  })

  it('scales to the width when the screen is narrow for its height', () => {
    // 844px phone: 844 - 48 (top toolbar) - 144 (bottom toolbars) = 652.
    // 80px is kept on each side for the map button.
    const scale = calculateClassicScale({ width: 390, height: 644 })

    expect(scale).toBeCloseTo((390 - 160) / 324)
  })

  it('never scales the card above its natural size', () => {
    expect(calculateClassicScale({ width: 1200, height: 1200 })).toBe(1)
  })

  it('returns 0 when there is no room', () => {
    expect(calculateClassicScale({ width: 0, height: 0 })).toBe(0)
  })
})
