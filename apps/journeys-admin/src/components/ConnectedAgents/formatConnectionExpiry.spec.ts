import { formatConnectionExpiry } from './formatConnectionExpiry'

describe('formatConnectionExpiry', () => {
  beforeEach(() => vi.setSystemTime(new Date(2026, 11, 15)))

  afterEach(() => vi.useRealTimers())

  it('uses the locale order and omits the current year', () => {
    const date = '2026-12-20T10:00:00'
    expect(formatConnectionExpiry(date, 'en-GB')).toBe('20 December')
    expect(formatConnectionExpiry(date, 'en-US')).toBe('December 20')
  })

  it('includes the year for dates outside the current year', () => {
    expect(formatConnectionExpiry('2027-01-10T10:00:00', 'en-GB')).toBe(
      '10 January 2027'
    )
  })
})
