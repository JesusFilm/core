import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'vitest'

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function runFixture(context, source) {
  const directory = mkdtempSync(join(tmpdir(), 'mcp-unit-'))
  context.onTestFinished(() =>
    rmSync(directory, { recursive: true, force: true })
  )
  mkdirSync(resolve(directory, 'tools/scripts'), { recursive: true })
  mkdirSync(resolve(directory, 'fixture'))
  writeFileSync(
    resolve(directory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: JSON.parse(
        readFileSync(resolve(workspace, 'package.json'), 'utf8')
      ).packageManager
    })
  )
  symlinkSync(
    resolve(workspace, 'node_modules'),
    resolve(directory, 'node_modules')
  )
  for (const file of ['test-mcp-unit.mjs', 'mcp-unit-reporter.mjs'])
    copyFileSync(
      resolve(workspace, 'tools/scripts', file),
      resolve(directory, 'tools/scripts', file)
    )
  writeFileSync(
    resolve(directory, 'tools/scripts/mcp-unit-suites.json'),
    JSON.stringify({
      fixture: { root: 'fixture', files: ['fixture/control.spec.mjs'] }
    })
  )
  writeFileSync(
    resolve(directory, 'fixture/vitest.unit.config.mts'),
    `export default {
      test: {
        include: ['fixture/*.spec.mjs'],
        retry: 0,
        passWithNoTests: false,
        coverage: { enabled: false }
      }
    }`
  )
  if (source !== undefined)
    writeFileSync(resolve(directory, 'fixture/control.spec.mjs'), source)
  const result = spawnSync(
    process.execPath,
    [resolve(directory, 'tools/scripts/test-mcp-unit.mjs'), 'fixture'],
    { cwd: directory, encoding: 'utf8', timeout: 30000 }
  )
  assert.ifError(result.error)
  const reportPath = resolve(
    directory,
    'coverage/unit-results/fixture/tests.json'
  )
  if (source !== undefined)
    assert.ok(existsSync(reportPath), result.stdout + result.stderr)
  const report = existsSync(reportPath)
    ? JSON.parse(readFileSync(reportPath, 'utf8'))
    : undefined
  return { result, report }
}

test('accepts a clean first attempt with the pinned Vitest runner', (context) => {
  const { result, report } = runFixture(
    context,
    `import { expect, test } from 'vitest'
     test('passes once', () => expect(true).toBe(true))`
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.equal(report.numPassedTests, 1)
  assert.deepEqual(
    report.testResults[0].assertionResults[0].failureMessages,
    []
  )
  assert.equal(report.testResults[0].assertionResults[0].meta.mcpRetryCount, 0)
})

test('rejects a test that fails then passes on retry', (context) => {
  const { result, report } = runFixture(
    context,
    `import { expect, test } from 'vitest'
     let attempts = 0
     test('passes only on retry', { retry: 1 }, () => {
       attempts += 1
       expect(attempts).toBe(2)
     })`
  )
  assert.equal(report.success, true)
  assert.equal(report.numPassedTests, 1)
  const assertion = report.testResults[0].assertionResults[0]
  assert.equal(assertion.status, 'passed')
  assert.equal(assertion.failureMessages.length, 1)
  assert.equal(assertion.meta.mcpRetryCount, 1)
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stderr, /MCP unit inventory was not completely executed/)
})

test('rejects retry diagnostics even when prior failure messages were cleared', (context) => {
  const { result, report } = runFixture(
    context,
    `import { expect, test } from 'vitest'
     let attempts = 0
     test('clears earlier errors', { retry: 1 }, ({ task }) => {
       attempts += 1
       if (attempts === 2) task.result.errors = []
       expect(attempts).toBe(2)
     })`
  )
  assert.equal(report.success, true)
  const assertion = report.testResults[0].assertionResults[0]
  assert.equal(assertion.status, 'passed')
  assert.deepEqual(assertion.failureMessages, [])
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.equal(assertion.meta.mcpRetryCount, 1)
  assert.match(result.stderr, /MCP unit inventory was not completely executed/)
})

test('rejects a passed assertion retaining an earlier failure without retries', (context) => {
  const { result, report } = runFixture(
    context,
    `import { test } from 'vitest'
     test('retains a failure', ({ task }) => {
       task.result.errors = [{ message: 'earlier attempt failed' }]
     })`
  )
  const assertion = report.testResults[0].assertionResults[0]
  assert.equal(report.success, true)
  assert.equal(assertion.status, 'passed')
  assert.deepEqual(assertion.failureMessages, ['earlier attempt failed'])
  assert.equal(assertion.meta.mcpRetryCount, 0)
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stderr, /MCP unit inventory was not completely executed/)
})

for (const mode of ['skip', 'todo']) {
  test(`rejects ${mode} tests`, (context) => {
    const { result, report } = runFixture(
      context,
      `import { test } from 'vitest'
       test('passes', () => {})
       test.${mode}('does not run', () => {})`
    )
    assert.equal(report.numPassedTests, 1)
    assert.equal(
      mode === 'skip' ? report.numPendingTests : report.numTodoTests,
      1
    )
    assert.notEqual(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stderr, /Incomplete MCP unit execution/)
  })
}

test('rejects a missing required file', (context) => {
  const { result, report } = runFixture(context)
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stderr, /ENOENT.*fixture\/control.spec.mjs/)
  assert.equal(report, undefined)
})
