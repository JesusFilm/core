import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import commonConfig from '../../libs/shared/eslint/common.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url))

export default [
  ...commonConfig,
  noCommentsConfig,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir
      }
    }
  },
  {
    files: ['**/*.spec.ts'],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ['./tsconfig.spec.json'],
        tsconfigRootDir
      }
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      'import/dynamic-import-chunkname': 'off'
    }
  }
]
