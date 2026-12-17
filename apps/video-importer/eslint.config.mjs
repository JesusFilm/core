import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import commonConfig from '../../libs/shared/eslint/common.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url))

export default [
  ...commonConfig,
  noCommentsConfig,
  {
    ignores: ['apps/video-importer/src/**/*.spec.ts']
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir
      }
    }
  }
]
