import commonConfig from '../../shared/eslint/common.mjs'
import { noCommentsConfig } from '../../shared/eslint-rules/noComments.mjs'

export default [
  ...commonConfig,
  {
    ignores: ['libs/shared/dev-hosts/jest.config.ts']
  },
  noCommentsConfig
]
