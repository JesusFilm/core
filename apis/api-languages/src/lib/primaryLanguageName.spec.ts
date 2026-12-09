import { prismaMock } from '../../test/prismaMock'

import {
  ENGLISH_LANGUAGE_ID,
  demoteNonEnglishPrimaryNames
} from './primaryLanguageName'

describe('demoteNonEnglishPrimaryNames', () => {
  it('demotes every non-English primary name of the language', async () => {
    await demoteNonEnglishPrimaryNames('496')

    expect(prismaMock.languageName.updateMany).toHaveBeenCalledWith({
      where: {
        parentLanguageId: '496',
        languageId: { not: ENGLISH_LANGUAGE_ID },
        primary: true
      },
      data: { primary: false }
    })
  })
})
