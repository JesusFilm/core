import { evaluatePreconditions, onlyIfHeaders } from './preconditions'

const object = {
  httpEtag: '"abc"',
  uploaded: new Date('2026-12-04T12:00:00.750Z')
}
const LAST_MODIFIED = 'Fri, 04 Dec 2026 12:00:00 GMT'

function evaluate(headers: Record<string, string>): string {
  return evaluatePreconditions(new Headers(headers), object)
}

describe('evaluatePreconditions', () => {
  it('proceeds without conditions', () => {
    expect(evaluate({})).toBe('proceed')
  })

  describe('If-Match', () => {
    it.each([
      ['"abc"', 'proceed'],
      ['"x", "abc"', 'proceed'],
      ['*', 'proceed'],
      ['"x"', 'failed'],
      // Strong comparison: a weak tag never matches.
      ['W/"abc"', 'failed']
    ])('%s → %s', (value, outcome) => {
      expect(evaluate({ 'if-match': value })).toBe(outcome)
    })
  })

  describe('If-None-Match', () => {
    it.each([
      ['"abc"', 'not-modified'],
      ['W/"abc"', 'not-modified'],
      ['"x", W/"abc"', 'not-modified'],
      ['*', 'not-modified'],
      ['"x"', 'proceed']
    ])('%s → %s', (value, outcome) => {
      expect(evaluate({ 'if-none-match': value })).toBe(outcome)
    })
  })

  it('compares dates at the one-second precision of Last-Modified', () => {
    expect(evaluate({ 'if-modified-since': LAST_MODIFIED })).toBe(
      'not-modified'
    )
    expect(evaluate({ 'if-unmodified-since': LAST_MODIFIED })).toBe('proceed')
    expect(
      evaluate({ 'if-unmodified-since': 'Fri, 04 Dec 2026 11:59:59 GMT' })
    ).toBe('failed')
    expect(
      evaluate({ 'if-modified-since': 'Fri, 04 Dec 2026 11:59:59 GMT' })
    ).toBe('proceed')
  })

  it('ignores invalid dates', () => {
    expect(evaluate({ 'if-modified-since': 'yesterday' })).toBe('proceed')
    expect(evaluate({ 'if-unmodified-since': 'yesterday' })).toBe('proceed')
  })

  it('checks If-Match before If-None-Match', () => {
    expect(evaluate({ 'if-match': '"old"', 'if-none-match': '"old"' })).toBe(
      'failed'
    )
    expect(evaluate({ 'if-match': '"abc"', 'if-none-match': '"abc"' })).toBe(
      'not-modified'
    )
  })

  it('ignores each date condition when its entity-tag condition is sent', () => {
    expect(
      evaluate({
        'if-match': '"abc"',
        'if-unmodified-since': 'Mon, 01 Jan 2001 00:00:00 GMT'
      })
    ).toBe('proceed')
    expect(
      evaluate({
        'if-none-match': '"x"',
        'if-modified-since': 'Fri, 01 Jan 2100 00:00:00 GMT'
      })
    ).toBe('proceed')
  })
})

describe('onlyIfHeaders', () => {
  it('keeps the entity-tag conditions over their date counterparts', () => {
    const headers = onlyIfHeaders(
      new Headers({
        'if-match': '"a"',
        'if-unmodified-since': LAST_MODIFIED,
        'if-none-match': '"b"',
        'if-modified-since': LAST_MODIFIED,
        range: 'bytes=0-1'
      })
    )

    expect(Object.fromEntries(headers.entries())).toEqual({
      'if-match': '"a"',
      'if-none-match': '"b"'
    })
  })

  it('keeps the date conditions when no entity tags are sent', () => {
    const headers = onlyIfHeaders(
      new Headers({
        'if-unmodified-since': LAST_MODIFIED,
        'if-modified-since': LAST_MODIFIED
      })
    )

    expect(Object.fromEntries(headers.entries())).toEqual({
      'if-unmodified-since': LAST_MODIFIED,
      'if-modified-since': LAST_MODIFIED
    })
  })
})
