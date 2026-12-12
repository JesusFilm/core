import nextConfig from '../../libs/shared/eslint/next.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [
  ...nextConfig,
  noCommentsConfig,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@next/next/no-html-link-for-pages': ['error', 'apps/short-links/pages'],
      'i18next/no-literal-string': 'off'
    }
  },
  {
    ignores: [
      'apps/short-links/.next/**/*',
      'apps/short-links/vitest.config.mts'
    ]
  }
]
