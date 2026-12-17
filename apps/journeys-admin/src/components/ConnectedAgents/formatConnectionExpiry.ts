export function formatConnectionExpiry(
  expiry: string,
  locale?: string
): string {
  const date = new Date(expiry)
  if (Number.isNaN(date.getTime())) return expiry

  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  }).format(date)
}
