import { countries } from '../phoneCountries'

/** Validate a complete editor-compatible destination and retain its formatting. */
export function normalizeActionPhone(
  phone: string,
  countryCode: string
): string {
  const country = countries.find(
    (country) => country.countryCode === countryCode
  )
  if (!country || !/^\+?[0-9][0-9 ().-]*$/.test(phone))
    throw new Error('VALIDATION_FAILED')

  const prefix = country.callingCode.replace(/\D/g, '')
  const complete = phone.startsWith('+') ? phone : `+${prefix}${phone}`
  const digits = complete.replace(/\D/g, '')
  if (
    !digits.startsWith(prefix) ||
    !/^[1-9]\d*$/.test(digits.slice(prefix.length)) ||
    digits.length < 3 ||
    digits.length > 15
  )
    throw new Error('VALIDATION_FAILED')

  return complete
}
