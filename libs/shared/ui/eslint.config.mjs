import nextConfig from '../../shared/eslint/next.mjs'
import { noCommentsConfig } from '../../shared/eslint-rules/noComments.mjs'

export default [
  ...nextConfig,
  noCommentsConfig,
  {
    ignores: ['libs/shared/ui/vitest.config.mts']
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'no-void': ['error', { allowAsStatement: true }],
      '@typescript-eslint/no-misused-promises': 'off',
      '@typescript-eslint/require-await': 'off'
    }
  }
]
