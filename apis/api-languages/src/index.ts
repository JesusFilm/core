import { createServer } from 'node:http'

import { startRuntimeMetrics } from '@core/yoga/runtimeMetrics'

import { logger } from './logger'
import { yoga } from './yoga'

import './workers/server'

// Logs event loop stalls and long GC pauses so the multi-second gaps seen in
// api-languages traces can be matched to a cause by timestamp.
startRuntimeMetrics({ logger: logger.child({ module: 'runtime' }) })

const port = 4003
// eslint-disable-next-line @typescript-eslint/no-misused-promises
createServer(yoga).listen(port, () => {
  logger.info(
    { module: 'server', port, url: `http://localhost/graphql` },
    'waiting for requests'
  )
})
