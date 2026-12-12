import { vi } from 'vitest'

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

  // ISO 8601 is not an HTTP-date, although `Date.parse` accepts it.
  it('ignores ISO 8601 dates', () => {
    expect(evaluate({ 'if-unmodified-since': '2026-12-04' })).toBe('proceed')
    expect(evaluate({ 'if-modified-since': '2026-12-05' })).toBe('proceed')
    expect(evaluate({ 'if-modified-since': '2026-12-05T00:00:00Z' })).toBe(
      'proceed'
    )
  })

  describe('at the RFC 850 fifty-year boundary', () => {
    // On 2026-12-11, 31-Dec-76 is more than 50 years ahead as 2076, so it
    // means 1976: the object was modified after it.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-11T00:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('reads 31-Dec-76 as 1976: If-Unmodified-Since fails, If-Modified-Since proceeds', () => {
      const date = 'Thursday, 31-Dec-76 00:00:00 GMT'
      expect(evaluate({ 'if-unmodified-since': date })).toBe('failed')
      expect(evaluate({ 'if-modified-since': date })).toBe('proceed')
    })
  })

  it('accepts the obsolete HTTP-date formats', () => {
    expect(
      evaluate({ 'if-unmodified-since': 'Friday, 04-Dec-26 11:59:59 GMT' })
    ).toBe('failed')
    expect(evaluate({ 'if-modified-since': 'Fri Dec  4 12:00:00 2026' })).toBe(
      'not-modified'
    )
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

  it('drops dates that are not HTTP-dates', () => {
    const headers = onlyIfHeaders(
      new Headers({
        'if-unmodified-since': '2026-12-04',
        'if-modified-since': 'yesterday'
      })
    )

    expect(Object.fromEntries(headers.entries())).toEqual({})
  })
})
