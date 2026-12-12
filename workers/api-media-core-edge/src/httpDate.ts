const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
]
const MONTH = `(${MONTHS.join('|')})`
const DAY_NAME = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)'
const LONG_DAY_NAME =
  '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)'
const TIME = '(\\d{2}):(\\d{2}):(\\d{2})'

/** `Sun, 06 Nov 1994 08:49:37 GMT` */
const IMF_FIXDATE = new RegExp(
  `^${DAY_NAME}, (\\d{2}) ${MONTH} (\\d{4}) ${TIME} GMT$`
)
/** `Sunday, 06-Nov-94 08:49:37 GMT` (obsolete RFC 850) */
const RFC850_DATE = new RegExp(
  `^${LONG_DAY_NAME}, (\\d{2})-${MONTH}-(\\d{2}) ${TIME} GMT$`
)
/** `Sun Nov  6 08:49:37 1994` (obsolete asctime) */
const ASCTIME_DATE = new RegExp(
  `^${DAY_NAME} ${MONTH} ([ \\d]\\d) ${TIME} (\\d{4})$`
)

interface DateParts {
  day: string
  month: string
  /** Four digits, or two for an RFC 850 date (see `parseHttpDate`). */
  year: string
  hour: string
  minute: string
  second: string
}

function matchParts(value: string): DateParts | null {
  const imf = IMF_FIXDATE.exec(value)
  if (imf !== null) {
    const [, day, month, year, hour, minute, second] = imf
    return { day, month, year, hour, minute, second }
  }
  const rfc850 = RFC850_DATE.exec(value)
  if (rfc850 !== null) {
    const [, day, month, year, hour, minute, second] = rfc850
    return { day, month, year, hour, minute, second }
  }
  const asctime = ASCTIME_DATE.exec(value)
  if (asctime !== null) {
    const [, month, day, hour, minute, second, year] = asctime
    return { day, month, year, hour, minute, second }
  }
  return null
}

interface Timestamp {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/** Epoch milliseconds. Unlike `Date.UTC`, years 0-99 are taken literally. */
function rawUtc(time: Timestamp): number {
  const date = new Date(
    Date.UTC(2000, time.month, time.day, time.hour, time.minute, time.second)
  )
  date.setUTCFullYear(time.year)
  return date.getTime()
}

/** Like `rawUtc`, but `null` for a day the month does not have (`31 Feb`). */
function utc(time: Timestamp): number | null {
  const result = rawUtc(time)
  return new Date(result).getUTCDate() === time.day ? result : null
}

/** `now` plus 50 calendar years, the RFC 850 two-digit-year boundary. */
function fiftyYearsAfter(now: Date): number {
  const boundary = new Date(now.getTime())
  boundary.setUTCFullYear(now.getUTCFullYear() + 50)
  return boundary.getTime()
}

/**
 * Parses an HTTP-date (RFC 9110 §5.6.7) in any of its three accepted formats,
 * to epoch milliseconds. Anything else, including ISO 8601 dates that
 * `Date.parse` would accept, is not an HTTP-date and yields `null`.
 *
 * An RFC 850 date has a two-digit year. RFC 9110 reads a timestamp that
 * appears to be more than 50 years in the future as the most recent past year
 * with those digits, so this takes the latest such year whose complete
 * timestamp is at most 50 years after `now`.
 */
export function parseHttpDate(
  value: string | null,
  now: Date = new Date()
): number | null {
  if (value === null) return null
  const parts = matchParts(value)
  if (parts === null) return null

  const hour = Number(parts.hour)
  const minute = Number(parts.minute)
  const second = Number(parts.second)
  if (hour > 23 || minute > 59 || second > 60) return null

  const timestamp: Timestamp = {
    year: Number(parts.year),
    month: MONTHS.indexOf(parts.month),
    day: Number(parts.day),
    hour,
    minute,
    // A leap second (:60) is the last moment of its minute.
    second: Math.min(second, 59)
  }
  if (parts.year.length === 4) return utc(timestamp)

  // Two-digit year: start a century ahead and step back until the complete
  // timestamp is no more than 50 years after `now`.
  const boundary = fiftyYearsAfter(now)
  let year = (Math.floor(now.getUTCFullYear() / 100) + 1) * 100 + timestamp.year
  while (rawUtc({ ...timestamp, year }) > boundary) year -= 100
  return utc({ ...timestamp, year })
}
