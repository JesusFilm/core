import nextConfig from '../../libs/shared/eslint/next.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [
  ...nextConfig,
  noCommentsConfig,
  {
    // `**/` so the patterns match whether ESLint's base path is this folder
    // (direct run) or the workspace root (nx lint). next-env.d.ts is a build
    // artefact.
    ignores: ['**/postcss.config.mjs', '**/next-env.d.ts']
  },
  {
    // Coss UI primitives are copied in from the registry and kept as written.
    files: ['**/src/components/ui/**/*.tsx'],
    rules: { 'import/no-namespace': 'off' }
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@next/next/no-html-link-for-pages': [
        'error',
        'apps/short-links-admin/src/pages'
      ],
      'i18next/no-literal-string': 'off'
    }
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-misused-promises': 'off',
      '@typescript-eslint/no-unnecessary-type-assertion': 'warn'
    }
  }
]
