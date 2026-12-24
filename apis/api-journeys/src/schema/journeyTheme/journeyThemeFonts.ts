import { FONT_FAMILIES } from '@core/shared/ui/fontFamilies'

import { assertFontFamily } from '../campaign/validation'

const fontFields = ['headerFont', 'bodyFont', 'labelFont'] as const
type FontField = (typeof fontFields)[number]
type FontOverrides = Partial<Record<FontField, string | null>>

export function supportedFont(font: string | null): string | null {
  return font != null && FONT_FAMILIES.includes(font) ? font : null
}

export function journeyThemeFonts(
  input: FontOverrides,
  operation: 'create' | 'update'
): FontOverrides {
  const fonts: FontOverrides = {}
  for (const field of fontFields) {
    const value = input[field]
    if (value == null && operation === 'update') continue
    fonts[field] = assertFontFamily(value ?? null, field)
  }
  return fonts
}
