export interface OfferedLanguage {
  bcp47: string
  name: string
  nativeName: string
}

export type OfferedSet = () => Promise<OfferedLanguage[]>

const STUB: OfferedLanguage[] = [
  { bcp47: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { bcp47: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
  { bcp47: 'de', name: 'German', nativeName: 'Deutsch' },
  { bcp47: 'en', name: 'English', nativeName: 'English' },
  { bcp47: 'es', name: 'Spanish, Latin American', nativeName: 'Español' },
  { bcp47: 'fa', name: 'Farsi, Western', nativeName: 'فارسی' },
  { bcp47: 'fil', name: 'Tagalog', nativeName: 'Wikang Tagalog' },
  { bcp47: 'fr', name: 'French', nativeName: 'Français' },
  { bcp47: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { bcp47: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { bcp47: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { bcp47: 'ja', name: 'Japanese', nativeName: '日本語' },
  { bcp47: 'kk', name: 'Kazakh', nativeName: 'Қазақ тілі' },
  { bcp47: 'ko', name: 'Korean', nativeName: '한국어' },
  { bcp47: 'mn', name: 'Mongolian, Halh', nativeName: 'Монгол хэл' },
  { bcp47: 'pt', name: 'Portuguese, Brazil', nativeName: 'Português' },
  { bcp47: 'ru', name: 'Russian', nativeName: 'Русский' },
  { bcp47: 'th', name: 'Thai', nativeName: 'ภาษาไทย' },
  { bcp47: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { bcp47: 'ur', name: 'Urdu', nativeName: 'اردو' },
  { bcp47: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' }
]

export const stubOfferedSet: OfferedSet = async () => STUB
