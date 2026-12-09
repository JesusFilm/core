import { trace } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { registerInstrumentations } from '@opentelemetry/instrumentation'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base'
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION
} from '@opentelemetry/semantic-conventions'
import { AttributeNames, SpanNames } from '@pothos/tracing-opentelemetry'
import { print } from 'graphql'
import { Plugin } from 'graphql-yoga'

import { PrismaInstrumentation } from '@prisma/instrumentation'

const envAttributes = process.env.OTEL_RESOURCE_ATTRIBUTES ?? ''

// Parse the environment variable string into an object
const attributes = envAttributes
  .split(',')
  .reduce<Record<string, string>>((acc, curr) => {
    const [key, value] = curr.split('=')
    if (typeof key === 'string' && typeof value === 'string') {
      acc[key.trim()] = value.trim()
    }
    return acc
  }, {})

const resource = resourceFromAttributes({
  [ATTR_SERVICE_NAME]: process.env.SERVICE_NAME,
  [ATTR_SERVICE_VERSION]: attributes['service.version'] ?? '0.0.1'
})

export const provider = new NodeTracerProvider({
  resource,
  spanProcessors: [
    // Batch, not Simple: SimpleSpanProcessor serializes and sends one gRPC
    // export per finished span on the request thread, and the OTLP exporter
    // drops any export once 30 are in flight ('Concurrent export limit
    // reached'). A heavy operation ends dozens of Prisma spans at once, so
    // spans went missing from prod traces. Batching sends one export per
    // second (or per 512 spans) and queues up to 2048 between exports.
    // Up to a second of spans can be lost when a task stops.
    new BatchSpanProcessor(
      new OTLPTraceExporter({
        url: 'http://0.0.0.0:4317'
      }),
      { scheduledDelayMillis: 1000 }
    )
  ]
})

provider.register()

registerInstrumentations({
  instrumentations: [
    new HttpInstrumentation({
      // Health checks: the readiness endpoint, and Yoga's /health liveness
      // endpoint that load balancers may poll every few seconds.
      ignoreIncomingRequestHook: (req) =>
        (req.url?.includes('/.well-known/apollo/server-health') ?? false) ||
        req.url === '/health' ||
        (req.url?.startsWith('/health?') ?? false)
    }),
    new PrismaInstrumentation()
  ]
})

export const tracingPlugin: Plugin = {
  onExecute: ({ setExecuteFn, executeFn }) => {
    setExecuteFn(
      async (options) =>
        await tracer.startActiveSpan(
          SpanNames.EXECUTE,
          {
            attributes: {
              [AttributeNames.OPERATION_NAME]:
                options.operationName ?? undefined,
              [AttributeNames.SOURCE]: print(options.document)
            }
          },
          async (span) => {
            try {
              const result = await executeFn(options)

              return result
            } catch (error) {
              span.recordException(error as Error)
              throw error
            } finally {
              span.end()
            }
          }
        )
    )
  }
}

export const tracer = trace.getTracer('graphql')
