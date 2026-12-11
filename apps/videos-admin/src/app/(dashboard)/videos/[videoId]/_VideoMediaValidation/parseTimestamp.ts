const HMS_PATTERN = /^(\d{1,2}):(\d{2}):(\d{2})$/
const MS_PATTERN = /^(\d{1,2}):(\d{2})$/

/**
 * Strictly parses `H:MM:SS`/`HH:MM:SS` or `M:SS`/`MM:SS` into seconds.
 * Empty input yields `null`; anything malformed yields `undefined`.
 */
export function parseTimestamp(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return null

  const hms = HMS_PATTERN.exec(trimmed)
  const ms = hms == null ? MS_PATTERN.exec(trimmed) : null
  if (hms == null && ms == null) return undefined

  const hours = hms == null ? 0 : Number(hms[1])
  const minutes = Number(hms?.[2] ?? ms?.[1])
  const seconds = Number(hms?.[3] ?? ms?.[2])
  if (minutes > 59 || seconds > 59) return undefined

  return hours * 3600 + minutes * 60 + seconds
}

/**
 * Formats seconds as `HH:MM:SS` with plain arithmetic, so durations of 24
 * hours or more keep their hours instead of wrapping like a time of day.
 */
export function formatTimestamp(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}
