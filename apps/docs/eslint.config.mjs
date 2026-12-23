import nextConfig from '../../libs/shared/eslint/next.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [
  ...nextConfig,
  { ignores: ['apps/docs/.docusaurus/*'] },
  {
    files: ['apps/docs/docusaurus.config.js'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off'
    }
  },
  noCommentsConfig
]
