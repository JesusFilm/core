import { JsonReporter } from 'vitest/reporters'

export default class McpUnitReporter extends JsonReporter {
  onTestCaseResult(test) {
    test.meta().mcpRetryCount = test.diagnostic()?.retryCount
  }
}
