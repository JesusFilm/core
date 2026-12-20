import {
  calculateClassicScale,
  calculateClassicZoomScale
} from './calculateClassicScale'

describe('calculateClassicScale', () => {
  it('scales the card to the height left between the toolbars', () => {
    // a short screen, such as a phone browser with its bars showing
    const scale = calculateClassicScale({ width: 390, height: 400 })

    expect(scale).toBeCloseTo((400 - 32) / 674)
  })

  it('scales to the width when the screen is narrow for its height', () => {
    // 844px phone: 844 - 48 (top toolbar) - 136 (bottom toolbars) = 660.
    // 72px is kept on each side for the map button.
    const scale = calculateClassicScale({ width: 390, height: 660 })

    expect(scale).toBeCloseTo((390 - 144) / 324)
  })

  it('never scales the card above its natural size', () => {
    expect(calculateClassicScale({ width: 1200, height: 1200 })).toBe(1)
  })

  it('returns 0 when there is no room', () => {
    expect(calculateClassicScale({ width: 0, height: 0 })).toBe(0)
  })
})

describe('calculateClassicZoomScale', () => {
  it('shows the card at its natural size when the screen is wide enough', () => {
    expect(calculateClassicZoomScale(390)).toBe(1)
  })

  it('fits the width of a narrow screen, keeping 16px on each side', () => {
    expect(calculateClassicZoomScale(320)).toBeCloseTo((320 - 32) / 324)
  })
})
