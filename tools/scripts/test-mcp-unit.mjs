import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import suites from './mcp-unit-suites.json' with { type: 'json' }

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const project = process.argv[2]
const suite = Object.hasOwn(suites, project) ? suites[project] : undefined
if (!suite || process.argv.length !== 3)
  throw new Error('Expected one MCP unit owner')
if (!suite.files.length || new Set(suite.files).size !== suite.files.length)
  throw new Error('Expected a nonempty unique unit inventory')
for (const file of suite.files)
  if (!statSync(resolve(workspace, file)).isFile())
    throw new Error(`Missing unit file: ${file}`)

const directory = resolve(workspace, 'coverage/unit-results', project)
mkdirSync(directory, { recursive: true })
const report = resolve(directory, 'tests.json')
rmSync(report, { force: true })
if (
  suite.coverageSources &&
  (!suite.coverageSources.length ||
    new Set(suite.coverageSources).size !== suite.coverageSources.length)
)
  throw new Error('Expected a nonempty unique source coverage inventory')
const coverageReport = resolve(
  workspace,
  'coverage',
  suite.root,
  'coverage-final.json'
)
if (suite.coverageSources) rmSync(coverageReport, { force: true })
const result = spawnSync(
  'pnpm',
  [
    'exec',
    'vitest',
    'run',
    '--config',
    resolve(workspace, suite.root, 'vitest.unit.config.mts'),
    '--maxWorkers=2',
    '--reporter=default',
    `--reporter=${resolve(workspace, 'tools/scripts/mcp-unit-reporter.mjs')}`,
    `--outputFile=${report}`
  ],
  { cwd: workspace, stdio: 'inherit' }
)
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
const execution = JSON.parse(readFileSync(report, 'utf8'))
if (
  !execution.success ||
  execution.numTotalTests <= 0 ||
  execution.numPassedTests !== execution.numTotalTests ||
  execution.numFailedTests !== 0 ||
  execution.numPendingTests !== 0 ||
  execution.numTodoTests !== 0
)
  throw new Error('Incomplete MCP unit execution')
const actual = execution.testResults.map((file) => file.name).sort()
const expected = suite.files.map((file) => resolve(workspace, file)).sort()
if (
  JSON.stringify(actual) !== JSON.stringify(expected) ||
  execution.testResults.some(
    (file) =>
      !file.assertionResults.length ||
      file.assertionResults.some(
        (test) =>
          test.status !== 'passed' ||
          test.failureMessages?.length > 0 ||
          test.meta?.mcpRetryCount !== 0
      )
  )
)
  throw new Error('MCP unit inventory was not completely executed')

if (suite.coverageSources) {
  const coverage = JSON.parse(readFileSync(coverageReport, 'utf8'))
  for (const file of suite.coverageSources) {
    const source = resolve(workspace, file)
    if (
      !statSync(source).isFile() ||
      !coverage[source] ||
      !Object.values(coverage[source].s).some((hits) => hits > 0)
    )
      throw new Error(`Missing owning-source coverage execution: ${file}`)
  }
}
