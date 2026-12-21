import { stepNodeFallbackPositions } from './stepNodeFallback'

describe('Admin fallback positions', () => {
  it('keeps breadth-first columns, unequal rows, shared joins and disconnected paths', () => {
    expect(
      Object.fromEntries(
        stepNodeFallbackPositions([
          { id: 'a', nextBlockId: 'b', actionTargets: ['c'], actionCount: 2 },
          { id: 'b', nextBlockId: 'd', actionTargets: [], actionCount: 0 },
          {
            id: 'c',
            nextBlockId: 'd',
            actionTargets: ['missing'],
            actionCount: 1
          },
          { id: 'd', nextBlockId: 'a', actionTargets: [], actionCount: 0 },
          { id: 'e', nextBlockId: null, actionTargets: [], actionCount: 0 }
        ])
      )
    ).toEqual({
      a: { x: 0, y: -8 },
      b: { x: 600, y: -8 },
      c: { x: 600, y: 145 },
      d: { x: 1200, y: -8 },
      e: { x: 1500, y: -8 }
    })
  })
})
