import commonConfig from '../../shared/eslint/common.mjs'
import { noCommentsConfig } from '../../shared/eslint-rules/noComments.mjs'

export default [
  ...commonConfig,
  noCommentsConfig,
  {
    ignores: ['libs/shared/ai/vitest.config.mts']
  }
]
