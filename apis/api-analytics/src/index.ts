import { serverHost } from '@core/yoga/serverHost'

import { createServer } from 'node:http'

import { logger } from './logger'
import { yoga } from './yoga'

const port = 4008
// eslint-disable-next-line @typescript-eslint/no-misused-promises
createServer(yoga).listen(port, serverHost(process.env), () => {
  logger.info(
    { module: 'server', port, url: `http://localhost/graphql` },
    'waiting for requests'
  )
})
