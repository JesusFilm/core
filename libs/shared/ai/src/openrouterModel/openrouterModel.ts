import { openrouter } from '@openrouter/ai-sdk-provider'

type AIModel = ReturnType<typeof openrouter.chat>

export type AIOperation<T> = (
  model: AIModel,
  abortSignal: AbortSignal
) => Promise<T>

const DEFAULT_MAX_RETRIES = 3
const BACKOFF_BASE_MS = 1000
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000

/**
 * Thrown when an AI operation does not settle within the configured timeout.
 *
 * Treated as fallback-eligible so a hung provider triggers the next model in
 * the chain rather than parking the caller forever.
 */
export class AiRequestTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`AI request timed out after ${timeoutMs}ms`)
    this.name = 'AiRequestTimeoutError'
  }
}

class ModelSwitchedError extends Error {
  constructor() {
    super('Another call already switched the session to a different model')
    this.name = 'ModelSwitchedError'
  }
}

function getMaxRetries(): number {
  const envValue = process.env.AI_MAX_RETRIES?.trim()
  if (envValue == null || envValue === '') return DEFAULT_MAX_RETRIES
  const parsed = Number(envValue)
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_MAX_RETRIES
  return parsed
}

function getRequestTimeoutMs(): number {
  const envValue = process.env.AI_REQUEST_TIMEOUT_MS?.trim()
  if (envValue == null || envValue === '') return DEFAULT_REQUEST_TIMEOUT_MS
  const parsed = Number(envValue)
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_REQUEST_TIMEOUT_MS
  return parsed
}

function getStatusCode(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined
  const err = error as unknown as Record<string, unknown>
  if (typeof err.statusCode === 'number') return err.statusCode
  const lastError = err.lastError as Record<string, unknown> | undefined
  if (typeof lastError?.statusCode === 'number') return lastError.statusCode
  return undefined
}

function isRateLimitError(error: unknown): boolean {
  return getStatusCode(error) === 429
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof AiRequestTimeoutError
}

function isFallbackEligible(error: unknown): boolean {
  if (isTimeoutError(error)) return true
  const code = getStatusCode(error)
  return code === 429 || code === 403
}

async function runWithTimeout<T>(
  model: AIModel,
  operation: AIOperation<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController()
  if (timeoutMs <= 0) return operation(model, controller.signal)

  const timeoutError = new AiRequestTimeoutError(timeoutMs)
  const timedOut = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(timeoutError))
  })
  const timer = setTimeout(() => controller.abort(timeoutError), timeoutMs)

  try {
    return await Promise.race([operation(model, controller.signal), timedOut])
  } catch (error) {
    if (controller.signal.aborted) throw timeoutError
    throw error
  } finally {
    clearTimeout(timer)
  }
}

async function retryWithBackoff<T>(
  model: AIModel,
  operation: AIOperation<T>,
  maxRetries: number,
  timeoutMs: number,
  hasSwitchedModel?: () => boolean
): Promise<T> {
  const clampedMaxRetries = Math.max(0, maxRetries)
  let lastError: unknown
  for (let attempt = 0; attempt <= clampedMaxRetries; attempt++) {
    if (attempt > 0) {
      const delayMs = BACKOFF_BASE_MS * Math.pow(2, attempt - 1)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (hasSwitchedModel?.()) throw new ModelSwitchedError()
    }
    try {
      return await runWithTimeout(model, operation, timeoutMs)
    } catch (error) {
      if (!isRateLimitError(error)) throw error
      lastError = error
    }
  }
  throw lastError
}

export interface OpenrouterFallbackSession {
  execute<T>(operation: AIOperation<T>): Promise<T>
}

/**
 * Creates a session-aware fallback from a list of model names.
 *
 * Models are tried in order. Once a model exhausts retries on a
 * 429, returns a 403 (key/quota limit), or times out, the next model
 * in the chain is used. Once a model is exhausted, all subsequent calls
 * in the same session skip directly to the current active model.
 *
 * Each attempt is bounded by a per-request timeout (`AI_REQUEST_TIMEOUT_MS`,
 * default 60s) so a hung provider request rejects instead of hanging forever.
 */
export function createOpenrouterFallbackSession(
  modelNames: string[]
): OpenrouterFallbackSession {
  const models = modelNames.map((name) => openrouter.chat(name))
  const maxRetries = getMaxRetries()
  const timeoutMs = getRequestTimeoutMs()
  let activeModelIndex = 0

  const hasSwitchedFrom = (modelIndex: number): boolean =>
    activeModelIndex !== modelIndex

  return {
    async execute<T>(operation: AIOperation<T>): Promise<T> {
      while (activeModelIndex < models.length) {
        const modelIndex = activeModelIndex

        try {
          return await retryWithBackoff(
            models[modelIndex],
            operation,
            maxRetries,
            timeoutMs,
            () => hasSwitchedFrom(modelIndex)
          )
        } catch (error) {
          if (error instanceof ModelSwitchedError) continue
          if (!isFallbackEligible(error)) throw error

          if (activeModelIndex < models.length - 1) {
            activeModelIndex = modelIndex + 1
            continue
          }

          throw error
        }
      }

      return retryWithBackoff(
        models[models.length - 1],
        operation,
        maxRetries,
        timeoutMs
      )
    }
  }
}

/**
 * Stateless fallback helper — thin wrapper around a single-use session.
 */
export async function withOpenrouterFallback<T>(
  operation: AIOperation<T>,
  modelNames: string[]
): Promise<T> {
  return createOpenrouterFallbackSession(modelNames).execute(operation)
}
