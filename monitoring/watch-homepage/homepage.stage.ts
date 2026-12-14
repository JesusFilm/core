import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AlertEscalationBuilder,
  Frequency,
  MultiStepCheck,
  RetryStrategyBuilder
} from 'checkly/constructs'

new MultiStepCheck('public-watch-homepage-v1', {
  name: 'Public Watch homepage reachability',
  activated: true,
  muted: true,
  alertChannels: [],
  runtimeId: '2025.04',
  frequency: Frequency.EVERY_1M,
  locations: ['us-east-1'],
  runParallel: false,
  retryStrategy: RetryStrategyBuilder.singleRetry({
    baseBackoffSeconds: 10,
    sameRegion: true
  }),
  alertEscalationPolicy: AlertEscalationBuilder.timeBasedEscalation(5, {
    amount: 0,
    interval: 5
  }),
  code: { content: readFileSync(join(__dirname, 'homepage.api.js'), 'utf8') }
})
