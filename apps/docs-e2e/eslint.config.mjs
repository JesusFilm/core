import e2eConfig from '../../libs/shared/eslint/e2e.mjs'
import { noCommentsConfig } from '../../libs/shared/eslint-rules/noComments.mjs'

export default [...e2eConfig, noCommentsConfig]
