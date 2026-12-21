import { getClassicBlockControlsLayout } from './getClassicBlockControlsLayout'

describe('getClassicBlockControlsLayout', () => {
  const area = { left: 0, top: 50, width: 390, height: 600 }
  // a 324px wide card shown at half size, 72px from the area's left edge
  const frame = { left: 72, top: 70, width: 162, height: 300 }
  const scale = 0.5

  it('puts the handle left of the card and the controls right of it, level with the block', () => {
    const block = { left: 20, top: 200, width: 280, height: 40 }

    expect(
      getClassicBlockControlsLayout({
        area,
        frame,
        block,
        scale,
        controlsHeight: 80
      })
    ).toEqual({
      // block middle: 70 - 50 + (200 + 20) * 0.5 = 130
      handle: { x: 72 - 8 - 44, y: 96 },
      controls: { x: 72 + 162 + 8, y: 90 }
    })
  })

  it('follows the card when it has moved', () => {
    const block = { left: 20, top: 200, width: 280, height: 40 }
    const moved = { ...frame, left: frame.left - 100, top: frame.top + 30 }

    expect(
      getClassicBlockControlsLayout({
        area,
        frame: moved,
        block,
        scale,
        controlsHeight: 80
      })
    ).toEqual({
      handle: { x: -80, y: 126 },
      controls: { x: 142, y: 120 }
    })
  })

  it("lines the quick controls up with the card's top when the card is selected", () => {
    const { controls } = getClassicBlockControlsLayout({
      area,
      frame,
      scale,
      controlsHeight: 100
    })

    expect(controls).toEqual({ x: 72 + 162 + 8, y: 20 })
  })

  it('keeps both inside the card area for a block at its top or bottom', () => {
    const top = getClassicBlockControlsLayout({
      area,
      frame: { ...frame, top: 50 },
      block: { left: 0, top: 0, width: 324, height: 20 },
      scale,
      controlsHeight: 80
    })
    expect(top.handle.y).toBe(0)
    expect(top.controls.y).toBe(0)

    const bottom = getClassicBlockControlsLayout({
      area,
      frame: { ...frame, top: 50, height: 600 },
      block: { left: 0, top: 1180, width: 324, height: 20 },
      scale,
      controlsHeight: 80
    })
    expect(bottom.handle.y).toBe(532)
    expect(bottom.controls.y).toBe(520)
  })
})
