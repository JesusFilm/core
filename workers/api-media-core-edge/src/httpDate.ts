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
  year: number
  hour: string
  minute: string
  second: string
}

/**
 * RFC 9110 §5.6.7: a two-digit year more than 50 years in the future is the
 * most recent past year with those digits.
 */
function fullYear(twoDigits: string, now: Date): number {
  const currentYear = now.getUTCFullYear()
  const year = Math.floor(currentYear / 100) * 100 + Number(twoDigits)
  return year > currentYear + 50 ? year - 100 : year
}

function matchParts(value: string, now: Date): DateParts | null {
  const imf = IMF_FIXDATE.exec(value)
  if (imf !== null) {
    const [, day, month, year, hour, minute, second] = imf
    return { day, month, year: Number(year), hour, minute, second }
  }
  const rfc850 = RFC850_DATE.exec(value)
  if (rfc850 !== null) {
    const [, day, month, year, hour, minute, second] = rfc850
    return { day, month, year: fullYear(year, now), hour, minute, second }
  }
  const asctime = ASCTIME_DATE.exec(value)
  if (asctime !== null) {
    const [, month, day, hour, minute, second, year] = asctime
    return { day, month, year: Number(year), hour, minute, second }
  }
  return null
}

/**
 * Parses an HTTP-date (RFC 9110 §5.6.7) in any of its three accepted formats,
 * to epoch milliseconds. Anything else, including ISO 8601 dates that
 * `Date.parse` would accept, is not an HTTP-date and yields `null`.
 */
export function parseHttpDate(
  value: string | null,
  now: Date = new Date()
): number | null {
  if (value === null) return null
  const parts = matchParts(value, now)
  if (parts === null) return null

  const day = Number(parts.day)
  const month = MONTHS.indexOf(parts.month)
  const hour = Number(parts.hour)
  const minute = Number(parts.minute)
  const second = Number(parts.second)
  if (hour > 23 || minute > 59 || second > 60) return null

  // A leap second (:60) is the last moment of its minute.
  const time = Date.UTC(
    parts.year,
    month,
    day,
    hour,
    minute,
    Math.min(second, 59)
  )
  // Reject a day that does not exist in its month (`31 Feb`).
  if (new Date(time).getUTCDate() !== day) return null
  return time
}
