import { parseHttpDate } from './httpDate'

const NOV_6_1994 = Date.UTC(1994, 10, 6, 8, 49, 37)
const NOW = new Date('2026-12-09T00:00:00Z')

describe('parseHttpDate', () => {
  it.each([
    ['IMF-fixdate', 'Sun, 06 Nov 1994 08:49:37 GMT'],
    ['RFC 850', 'Sunday, 06-Nov-94 08:49:37 GMT'],
    ['asctime', 'Sun Nov  6 08:49:37 1994']
  ])('parses %s', (_name, value) => {
    expect(parseHttpDate(value, NOW)).toBe(NOV_6_1994)
  })

  it('parses a two-digit asctime day', () => {
    expect(parseHttpDate('Fri Dec 04 12:00:00 2026', NOW)).toBe(
      Date.UTC(2026, 11, 4, 12, 0, 0)
    )
  })

  it('reads an RFC 850 year more than 50 years ahead as the past century', () => {
    expect(parseHttpDate('Friday, 04-Dec-26 12:00:00 GMT', NOW)).toBe(
      Date.UTC(2026, 11, 4, 12, 0, 0)
    )
    expect(parseHttpDate('Thursday, 01-Jan-80 00:00:00 GMT', NOW)).toBe(
      Date.UTC(1980, 0, 1)
    )
  })

  it.each([
    ['null', null],
    ['ISO 8601 date', '2026-12-04'],
    ['ISO 8601 date-time', '2026-12-04T12:00:00Z'],
    ['words', 'yesterday'],
    ['a non-GMT zone', 'Sun, 06 Nov 1994 08:49:37 PST'],
    ['a missing weekday', '06 Nov 1994 08:49:37 GMT'],
    ['a single-digit day', 'Sun, 6 Nov 1994 08:49:37 GMT'],
    ['a lowercase month', 'Sun, 06 nov 1994 08:49:37 GMT'],
    ['an hour out of range', 'Sun, 06 Nov 1994 24:00:00 GMT'],
    ['a day the month lacks', 'Mon, 31 Feb 2026 00:00:00 GMT'],
    ['surrounding text', 'x Sun, 06 Nov 1994 08:49:37 GMT']
  ])('rejects %s', (_name, value) => {
    expect(parseHttpDate(value, NOW)).toBeNull()
  })
})
