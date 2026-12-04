import { byteRange } from './r2'

describe('byteRange', () => {
  it('reads offset and length', () => {
    expect(byteRange({ offset: 2, length: 4 }, 26)).toEqual({
      start: 2,
      end: 5
    })
  })

  it('reads an offset alone to the end of the object', () => {
    expect(byteRange({ offset: 20 }, 26)).toEqual({ start: 20, end: 25 })
  })

  it('reads a suffix', () => {
    expect(byteRange({ suffix: 4 }, 26)).toEqual({ start: 22, end: 25 })
  })

  it('clamps a suffix longer than the object to its start', () => {
    expect(byteRange({ suffix: 100 }, 26)).toEqual({ start: 0, end: 25 })
  })

  it('clamps a length past the end of the object', () => {
    expect(byteRange({ offset: 24, length: 100 }, 26)).toEqual({
      start: 24,
      end: 25
    })
  })

  // R2 returns ranges whose `suffix` key exists with an undefined value;
  // testing for the key instead of the value produced `bytes NaN-...`.
  it('ignores a suffix key that is present but undefined', () => {
    expect(byteRange({ offset: 2, length: 4, suffix: undefined }, 26)).toEqual({
      start: 2,
      end: 5
    })
    expect(byteRange({ offset: 20, suffix: undefined }, 26)).toEqual({
      start: 20,
      end: 25
    })
  })

  it('handles objects over 1 GB', () => {
    const size = 2 * 1024 ** 3
    expect(byteRange({ offset: size - 10 }, size)).toEqual({
      start: size - 10,
      end: size - 1
    })
  })
})
