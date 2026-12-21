export function formatConnectionExpiry(
  expiry: string,
  locale?: string,
  { includeTime = false }: { includeTime?: boolean } = {}
): string {
  const date = new Date(expiry)
  if (Number.isNaN(date.getTime())) return expiry

  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year:
      !includeTime && date.getFullYear() === new Date().getFullYear()
        ? undefined
        : 'numeric',
    ...(includeTime && {
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      timeZoneName: 'short'
    })
  }).format(date)
}
