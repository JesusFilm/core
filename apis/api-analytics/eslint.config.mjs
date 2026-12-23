import apiConfig from '../../libs/shared/eslint/api.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url))

export default [
  ...apiConfig,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir
      }
    }
  },
  noCommentsConfig
]
