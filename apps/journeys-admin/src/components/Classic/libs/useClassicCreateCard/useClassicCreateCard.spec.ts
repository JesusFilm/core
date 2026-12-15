import { getNewCardPosition } from './useClassicCreateCard'

describe('getNewCardPosition', () => {
  it('puts the card in the current card column, below the lowest card', () => {
    expect(
      getNewCardPosition(
        [
          { __typename: 'StepBlock', id: 'step1.id', x: 100, y: 50 },
          { __typename: 'StepBlock', id: 'step2.id', x: 500, y: 300 }
        ],
        'step1.id'
      )
    ).toEqual({ x: 100, y: 300 + 152 + 50 })
  })

  it('falls back to the origin when no positions are known', () => {
    expect(getNewCardPosition(undefined, 'step1.id')).toEqual({ x: 0, y: 0 })
  })
})
