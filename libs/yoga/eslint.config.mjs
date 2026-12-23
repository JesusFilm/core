import yogaConfig from '../../libs/shared/eslint/yogaWithReactEmail.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [
  ...yogaConfig,
  noCommentsConfig,
  {
    ignores: ['libs/yoga/vitest.config.mts']
  }
]
