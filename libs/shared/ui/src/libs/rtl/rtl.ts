export function getLocaleRTL(locale: string): boolean {
  const formattedLocale = locale.split('-')[0].toLowerCase()

  switch (formattedLocale) {
    case 'ar':
    case 'arc':
    case 'dv':
    case 'fa':
    case 'he':
    case 'khw':
    case 'ks':
    case 'ku':
    case 'ps':
    case 'ur':
    case 'yi':
      return true
    default:
      return false
  }
}
