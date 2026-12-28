import { randomUUID } from 'node:crypto'
import { type ServerResponse, createServer } from 'node:http'

import { hostHeaderValidation, toWebRequest } from '@modelcontextprotocol/node'
import {
  type McpServerFactory,
  createMcpHandler
} from '@modelcontextprotocol/server'
import pino, { type Logger } from 'pino'

import { createAuthoringAuthority } from './authoringAuthority'
import {
  type AuthoringFeatures,
  createAuthoringFeatures
} from './authoringFeatures'
import { type McpConfig } from './config'
import { createProtocolServer } from './protocol'
import {
  type ReadSession,
  createReadSession,
  isConnectionActive
} from './reads'

function respond(res: ServerResponse, status: number, message: string): void {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Connection: 'close'
  })
  res.end(JSON.stringify({ error: message }))
}

function challenge(res: ServerResponse, config: McpConfig): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer resource_metadata="${config.publicUrl.origin}/.well-known/oauth-protected-resource${config.publicUrl.pathname}"`
  )
  respond(res, 401, 'AUTHORIZATION_REQUIRED')
}

async function boundedBody(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks)
      size += value.byteLength
      if (size > limit) throw new Error('Response size limit')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** The optional factory is supplied by protocol tests, never by release configuration. */
export function createRuntime(
  config: McpConfig,
  options: {
    factory?: McpServerFactory
    logger?: Logger
    features?: AuthoringFeatures
  } = {}
) {
  const logger = options.logger ?? pino({ name: 'api-mcp', base: undefined })
  const executorId = randomUUID()
  const validateHost = hostHeaderValidation([config.publicUrl.hostname])
  let draining = false
  const features =
    options.features ??
    createAuthoringFeatures(config.authoring?.sdkKey, logger)
  const authoring = config.authoring
    ? createAuthoringAuthority(config.authoring, features, logger)
    : undefined
  const validateAuthoringHost = hostHeaderValidation([
    new URL(config.authoring?.internalUrl ?? config.publicUrl).hostname
  ])
  const active = new Set<AbortController>()
  // Public requests await these callbacks. They need independent bounded
  // capacity even when every public request slot is occupied.
  const activeDecisions = new Set<AbortController>()
  const outputSettlements = new Set<ReadSession>()
  let reporting = false
  async function retryOutputSettlements(): Promise<void> {
    if (reporting) return
    reporting = true
    try {
      for (const reads of outputSettlements) {
        try {
          await reads.settleOutput()
          outputSettlements.delete(reads)
        } catch {
          logger.warn({ event: 'output_settlement_pending' })
        }
      }
    } finally {
      reporting = false
    }
  }
  const settlementTimer = setInterval(() => {
    void retryOutputSettlements()
  }, 1000)
  settlementTimer.unref()
  const handlers = new Set<ReturnType<typeof createMcpHandler>>()

  const server = createServer((req, res) => {
    const startedAt = Date.now()
    res.on('finish', () => {
      logger.info({
        event: 'http_complete',
        status: res.statusCode,
        durationMs: Date.now() - startedAt
      })
    })
    if (req.url === '/health' || req.url === '/ready') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')
        respond(res, 405, 'Method not allowed')
        return
      }
      const ready = !draining && config.admissionEnabled
      res.writeHead(req.url === '/ready' && !ready ? 503 : 200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      })
      res.end(
        JSON.stringify({
          status:
            req.url === '/health' ? 'live' : ready ? 'ready' : 'unavailable',
          dataTools: Boolean(config.exchangeSecret)
        })
      )
      return
    }
    if (req.url === '/internal/authoring/decision') {
      if (!validateAuthoringHost(req, res)) return
      if (
        !authoring ||
        draining ||
        !config.admissionEnabled ||
        activeDecisions.size >= config.maxConcurrentRequests
      ) {
        respond(res, 503, 'Admission unavailable')
        return
      }
      const abort = new AbortController()
      activeDecisions.add(abort)
      const timer = setTimeout(() => abort.abort(), config.requestDeadlineMs)
      res.once('close', () => {
        clearTimeout(timer)
        abort.abort()
        activeDecisions.delete(abort)
      })
      void (async () => {
        const request = await toWebRequest(req, undefined, {
          signal: abort.signal,
          maxRequestBodySize: 4096
        })
        const response = await authoring(request)
        const body = await boundedBody(response, 4096)
        if (abort.signal.aborted || res.destroyed) return
        res.writeHead(response.status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        })
        res.end(body)
      })().catch(() => respond(res, 403, 'ACCESS_DENIED_OR_NOT_FOUND'))
      return
    }
    if (!validateHost(req, res)) return
    if (
      config.exchangeSecret &&
      req.url ===
        `/.well-known/oauth-protected-resource${config.publicUrl.pathname}` &&
      req.method === 'GET'
    ) {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      })
      res.end(
        JSON.stringify({
          resource: config.publicUrl.href,
          authorization_servers: [config.issuerUrl!.origin],
          scopes_supported: ['journeys:read', 'journeys:edit']
        })
      )
      return
    }
    if (req.headers.origin && req.headers.origin !== config.publicUrl.origin) {
      respond(res, 403, 'Origin denied')
      return
    }
    if (req.url !== config.publicUrl.pathname) {
      respond(res, 404, 'Not found')
      return
    }
    if (
      draining ||
      !config.admissionEnabled ||
      active.size >= config.maxConcurrentRequests
    ) {
      respond(res, 503, 'Admission unavailable')
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      respond(res, 405, 'Method not allowed')
      return
    }
    const abort = new AbortController()
    const token = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (config.exchangeSecret && (!token || token.length > 4096)) {
      challenge(res, config)
      return
    }
    const requestExecutorId = randomUUID()
    const reads = config.exchangeSecret
      ? createReadSession(
          config,
          token!,
          requestExecutorId,
          features,
          startedAt + config.requestDeadlineMs,
          logger
        )
      : undefined
    if (reads)
      logger.info({
        event: 'mcp_output_executor_started',
        executorId: requestExecutorId,
        processId: executorId
      })
    active.add(abort)
    const handler = createMcpHandler(
      options.factory ?? (() => createProtocolServer(reads)),
      {
        legacy: 'stateless',
        responseMode: 'json',
        maxSubscriptions: 0,
        maxRequestBodySize: config.maxRequestBytes,
        onerror: () => logger.warn({ event: 'protocol_rejected' })
      }
    )
    handlers.add(handler)
    const timer = setTimeout(() => {
      abort.abort()
      respond(res, 504, 'Request deadline exceeded')
      logger.warn({ event: 'request_deadline' })
    }, config.requestDeadlineMs)
    const cleanup = () => {
      clearTimeout(timer)
      abort.abort()
      active.delete(abort)
      handlers.delete(handler)
      if (reads) {
        outputSettlements.add(reads)
        void retryOutputSettlements()
      }
      void handler
        .close()
        .catch(() => logger.warn({ event: 'protocol_close_failed' }))
    }
    res.once('close', cleanup)
    req.once('aborted', () => abort.abort())

    const handle = async () => {
      if (config.exchangeSecret) {
        let connectionActive: boolean
        try {
          connectionActive = await isConnectionActive(config, token!)
        } catch {
          if (!abort.signal.aborted) respond(res, 503, 'DEPENDENCY_UNAVAILABLE')
          return
        }
        if (abort.signal.aborted || res.writableEnded || res.destroyed) return
        if (!connectionActive) {
          challenge(res, config)
          return
        }
      }
      // Keep the socket writable when the SDK stops reading an oversized
      // chunked body, so it can receive the bounded 413 response.
      const request = await toWebRequest(
        {
          method: req.method,
          url: req.url,
          headers: req.headers,
          [Symbol.asyncIterator]: () => req.iterator({ destroyOnReturn: false })
        },
        undefined,
        {
          signal: abort.signal,
          maxRequestBodySize: config.maxRequestBytes
        }
      )
      if (abort.signal.aborted) return
      const response = await handler.fetch(request)
      const buffered = await boundedBody(response, config.maxResponseBytes)
      const body = reads
        ? await reads.authorizeOutput(
            buffered,
            response.headers.get('content-type') ?? 'application/json'
          )
        : buffered
      if (body.length > config.maxResponseBytes)
        throw new Error('Response size limit')
      if (abort.signal.aborted || res.writableEnded || res.destroyed) return
      res.writeHead(response.status, {
        'Content-Type':
          response.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
        ...(response.headers.has('allow')
          ? { Allow: response.headers.get('allow')! }
          : {})
      })
      res.end(body)
    }
    void handle().catch((error: unknown) => {
      if (abort.signal.aborted) return
      const tooLarge =
        error instanceof Error && error.name === 'RequestBodyTooLargeError'
      respond(
        res,
        tooLarge ? 413 : 500,
        tooLarge ? 'Request size limit' : 'Request failed'
      )
      logger.warn({
        event: tooLarge ? 'request_size_limit' : 'request_failed',
        executorId: requestExecutorId
      })
    })
  })
  server.maxHeadersCount = 64
  server.headersTimeout = config.requestDeadlineMs
  server.requestTimeout = config.requestDeadlineMs
  server.setTimeout(config.requestDeadlineMs + 1000, (socket) =>
    socket.destroy()
  )

  async function listen(): Promise<void> {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(config.port, config.host, () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
    } catch (error) {
      await shutdown()
      throw error
    }
    logger.info({
      event: 'listening',
      dataTools: Boolean(config.exchangeSecret),
      executorId
    })
  }

  function beginDrain(): void {
    draining = true
  }

  async function shutdown(): Promise<void> {
    beginDrain()
    logger.info({ event: 'drain_started' })
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        for (const abort of active) abort.abort()
        for (const abort of activeDecisions) abort.abort()
        for (const handler of handlers)
          void handler.close().catch(() => undefined)
        server.closeAllConnections()
        resolve()
      }, config.drainDeadlineMs)
      server.close(() => {
        clearTimeout(timer)
        resolve()
      })
    })
    await retryOutputSettlements()
    clearInterval(settlementTimer)
    await features.close()
    logger.info({
      event: 'drain_complete',
      unresolvedOutput: outputSettlements.size
    })
  }

  return { server, listen, beginDrain, shutdown }
}
