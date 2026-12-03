import nextConfig from '../../libs/shared/eslint/next.mjs'

export default [
  ...nextConfig,
  {
    ignores: ['apps/arclight/next.config.js', 'apps/arclight/vitest.config.mts']
  },
  {
    files: ['apps/arclight/src/app/agents/**/*.tsx', 'src/app/agents/**/*.tsx'],
    rules: { 'i18next/no-literal-string': 'off' }
  }
]
