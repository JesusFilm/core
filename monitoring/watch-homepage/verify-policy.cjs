const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { test } = require('node:test')
const jiti = require('jiti').createJiti(__filename)
const config = jiti('./checkly.config.ts').default
const { parseProject } = require(
  join(dirname(require.resolve('checkly')), 'services/project-parser.js')
)

// Contract oracle for silent QA. Checkly runs the real clock and notification
// transitions. This model cannot measure the hosted dispatcher.
function replay(secondsRequired, observations) {
  const events = []
  let firstFailed
  let open = false
  for (const [second, failed] of observations) {
    if (!failed) {
      if (open) events.push(['recover', second])
      firstFailed = undefined
      open = false
      continue
    }
    firstFailed ??= second
    if (!open && second - firstFailed >= secondsRequired) {
      events.push(['eligible', second])
      open = true
    }
  }
  return events
}

test('silent provider payload and five-minute eligibility contract', async () => {
  const project = await parseProject({
    directory: __dirname,
    projectLogicalId: config.logicalId,
    projectName: config.projectName,
    checkMatch: config.checks.checkMatch
  })
  const { resources } = (await project.bundle()).synthesize()
  assert.deepEqual(
    resources.map((r) => [r.type, r.logicalId]),
    [['check', 'public-watch-homepage-v1']]
  )
  const settings = resources[0].payload
  assert.equal(
    settings.script,
    readFileSync(join(__dirname, 'homepage.api.js'), 'utf8')
  )
  assert.equal(settings.activated, true)
  assert.equal(settings.muted, true)
  assert.equal(settings.checkType, 'MULTI_STEP')
  assert.equal(settings.frequency, 1)
  assert.equal(settings.groupId, null)
  assert.equal(settings.useGlobalAlertSettings, false)
  assert.equal(settings.runParallel, false)
  assert.equal(settings.triggerIncident, undefined)
  assert.equal(settings.retryStrategy.type, 'SINGLE_RETRY')
  assert.equal(settings.retryStrategy.baseBackoffSeconds, 10)
  const policy = settings.alertSettings
  assert.equal(policy.escalationType, 'TIME_BASED')
  assert.equal(policy.reminders.amount, 0)
  assert.equal(policy.parallelRunFailureThreshold.enabled, false)
  const seconds = policy.timeBasedEscalation.minutesFailingThreshold * 60
  assert.equal(seconds, 300)
  const failing = [0, 60, 120, 180, 240].map((t) => [t, true])
  assert.deepEqual(
    replay(seconds, [...failing, [299, false], [300, false]]),
    []
  )
  assert.deepEqual(
    replay(seconds, [
      ...failing,
      [299, true],
      [300, true],
      [301, true],
      [360, true],
      [420, false],
      [480, false]
    ]),
    [
      ['eligible', 300],
      ['recover', 420]
    ]
  )
  assert.deepEqual(
    replay(seconds, [
      [0, true],
      [10, false],
      [60, true],
      [300, true],
      [360, true]
    ]),
    [['eligible', 360]]
  )
})
