import commonConfig from '../../libs/shared/eslint/common.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [...commonConfig, noCommentsConfig]
