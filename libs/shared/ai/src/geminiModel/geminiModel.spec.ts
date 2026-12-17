import { google } from '@ai-sdk/google'

import {
  createGeminiFallbackSession,
  getGeminiFallbackModel,
  getGeminiMaxRetries,
  getGeminiModel,
  isRateLimitError,
  withGeminiFallback
} from './geminiModel'

vi.mock('@ai-sdk/google', () => ({
  google: vi.fn((modelId: string) => ({ modelId }))
}))

const mockedGoogle = vi.mocked(google)

describe('geminiModel', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.GEMINI_MODEL
    delete process.env.GEMINI_FALLBACK_MODEL
    delete process.env.GEMINI_MAX_RETRIES
    mockedGoogle.mockClear()
  })

  afterAll(() => {
    process.env = originalEnv
  })

  describe('getGeminiModel', () => {
    it('should use gemini-2.5-flash by default', () => {
      getGeminiModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.5-flash')
    })

    it('should use GEMINI_MODEL env var when set', () => {
      process.env.GEMINI_MODEL = 'gemini-2.0-flash'
      getGeminiModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.0-flash')
    })

    it('should fall back to default for empty string', () => {
      process.env.GEMINI_MODEL = ''
      getGeminiModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.5-flash')
    })

    it('should fall back to default for whitespace-only string', () => {
      process.env.GEMINI_MODEL = '   '
      getGeminiModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.5-flash')
    })
  })

  describe('getGeminiFallbackModel', () => {
    it('should use gemini-2.0-flash by default', () => {
      getGeminiFallbackModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.0-flash')
    })

    it('should use GEMINI_FALLBACK_MODEL env var when set', () => {
      process.env.GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash-lite'
      getGeminiFallbackModel()
      expect(mockedGoogle).toHaveBeenCalledWith('gemini-2.5-flash-lite')
    })
  })

  describe('getGeminiMaxRetries', () => {
    it('should return default when GEMINI_MAX_RETRIES is not set', () => {
      expect(getGeminiMaxRetries()).toBe(3)
    })

    it('should respect GEMINI_MAX_RETRIES env var', () => {
      process.env.GEMINI_MAX_RETRIES = '5'
      expect(getGeminiMaxRetries()).toBe(5)
    })

    it('should handle GEMINI_MAX_RETRIES=0', () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      expect(getGeminiMaxRetries()).toBe(0)
    })

    it('should return default for non-numeric values', () => {
      process.env.GEMINI_MAX_RETRIES = 'abc'
      expect(getGeminiMaxRetries()).toBe(3)
    })

    it('should return default for empty string', () => {
      process.env.GEMINI_MAX_RETRIES = ''
      expect(getGeminiMaxRetries()).toBe(3)
    })

    it('should return default for negative values', () => {
      process.env.GEMINI_MAX_RETRIES = '-1'
      expect(getGeminiMaxRetries()).toBe(3)
    })

    it('should return default for fractional values', () => {
      process.env.GEMINI_MAX_RETRIES = '1.5'
      expect(getGeminiMaxRetries()).toBe(3)
    })

    it('should return default for Infinity', () => {
      process.env.GEMINI_MAX_RETRIES = 'Infinity'
      expect(getGeminiMaxRetries()).toBe(3)
    })
  })

  describe('isRateLimitError', () => {
    it('should return true for direct 429 error', () => {
      const error = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      expect(isRateLimitError(error)).toBe(true)
    })

    it('should return true for RetryError with 429 lastError', () => {
      const error = Object.assign(new Error('retry failed'), {
        lastError: { statusCode: 429 }
      })
      expect(isRateLimitError(error)).toBe(true)
    })

    it('should return false for non-429 error', () => {
      const error = Object.assign(new Error('server error'), {
        statusCode: 500
      })
      expect(isRateLimitError(error)).toBe(false)
    })

    it('should return false for non-Error values', () => {
      expect(isRateLimitError('string')).toBe(false)
      expect(isRateLimitError(null)).toBe(false)
    })
  })

  describe('withGeminiFallback', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should return result on success with primary model', async () => {
      const operation = vi.fn().mockResolvedValue('ok')
      const result = await withGeminiFallback(operation)
      expect(result).toBe('ok')
      expect(operation).toHaveBeenCalledTimes(1)
      expect(operation).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
    })

    it('should retry primary model with exponential backoff on 429', async () => {
      process.env.GEMINI_MAX_RETRIES = '2'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('retry-ok')

      const promise = withGeminiFallback(operation)
      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(2000)
      const result = await promise

      expect(result).toBe('retry-ok')
      expect(operation).toHaveBeenCalledTimes(3)
      for (const call of operation.mock.calls) {
        expect(call[0]).toEqual(
          expect.objectContaining({ modelId: 'gemini-2.5-flash' })
        )
      }
    })

    it('should fall back to secondary model after exhausting primary retries', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('fallback-ok')

      const promise = withGeminiFallback(operation)
      await vi.advanceTimersByTimeAsync(1000)
      const result = await promise

      expect(result).toBe('fallback-ok')
      expect(operation).toHaveBeenCalledTimes(3)
      expect(operation.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(operation.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(operation.mock.calls[2][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should fall back immediately when maxRetries is 0', async () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('fallback-ok')

      const result = await withGeminiFallback(operation)

      expect(result).toBe('fallback-ok')
      expect(operation).toHaveBeenCalledTimes(2)
      expect(operation.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(operation.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should fall back after exhausting retries on RetryError with 429 lastError', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const retryError = Object.assign(new Error('retry exhausted'), {
        lastError: { statusCode: 429 }
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(retryError)
        .mockRejectedValueOnce(retryError)
        .mockResolvedValueOnce('recovered')

      const promise = withGeminiFallback(operation)
      await vi.advanceTimersByTimeAsync(1000)
      const result = await promise

      expect(result).toBe('recovered')
      expect(operation).toHaveBeenCalledTimes(3)
    })

    it('should throw immediately on non-429 error', async () => {
      const error = new Error('bad request')
      const operation = vi.fn().mockRejectedValue(error)

      await expect(withGeminiFallback(operation)).rejects.toThrow('bad request')
      expect(operation).toHaveBeenCalledTimes(1)
    })

    it('should throw if fallback also fails', async () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi.fn().mockRejectedValue(rateLimitError)

      await expect(withGeminiFallback(operation)).rejects.toThrow(
        'rate limited'
      )
      expect(operation).toHaveBeenCalledTimes(2)
    })
  })

  describe('createGeminiFallbackSession', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should use primary model when no 429 occurs', async () => {
      const session = createGeminiFallbackSession()
      const operation = vi.fn().mockResolvedValue('ok')
      const result = await session.execute(operation)

      expect(result).toBe('ok')
      expect(operation).toHaveBeenCalledTimes(1)
      expect(operation).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
    })

    it('should keep using primary across multiple successful calls', async () => {
      const session = createGeminiFallbackSession()

      const op1 = vi.fn().mockResolvedValue('first')
      const op2 = vi.fn().mockResolvedValue('second')

      expect(await session.execute(op1)).toBe('first')
      expect(await session.execute(op2)).toBe('second')

      expect(op1.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(op2.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
    })

    it('should retry primary with exponential backoff on 429', async () => {
      process.env.GEMINI_MAX_RETRIES = '2'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('ok')

      const session = createGeminiFallbackSession()
      const promise = session.execute(operation)
      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(2000)
      const result = await promise

      expect(result).toBe('ok')
      expect(operation).toHaveBeenCalledTimes(3)
      for (const call of operation.mock.calls) {
        expect(call[0]).toEqual(
          expect.objectContaining({ modelId: 'gemini-2.5-flash' })
        )
      }
    })

    it('should switch to fallback after primary retries are exhausted', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const operation = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('fallback-ok')

      const session = createGeminiFallbackSession()
      const promise = session.execute(operation)
      await vi.advanceTimersByTimeAsync(1000)
      const result = await promise

      expect(result).toBe('fallback-ok')
      expect(operation).toHaveBeenCalledTimes(3)
      expect(operation.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(operation.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(operation.mock.calls[2][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should skip primary and use fallback directly on all subsequent calls after primary exhaustion', async () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()

      const op1 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('first-fallback')
      const result1 = await session.execute(op1)

      expect(result1).toBe('first-fallback')
      expect(op1.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(op1.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )

      const op2 = vi.fn().mockResolvedValue('second-fallback')
      const result2 = await session.execute(op2)

      expect(result2).toBe('second-fallback')
      expect(op2).toHaveBeenCalledTimes(1)
      expect(op2.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )

      const op3 = vi.fn().mockResolvedValue('third-fallback')
      await session.execute(op3)
      expect(op3.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should apply exponential backoff to fallback when useFallback is true', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()

      const op1 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('fallback-first')

      const p1 = session.execute(op1)
      await vi.advanceTimersByTimeAsync(1000)
      await p1

      const op2 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('fallback-retry-ok')

      const p2 = session.execute(op2)
      await vi.advanceTimersByTimeAsync(1000)
      const result2 = await p2

      expect(result2).toBe('fallback-retry-ok')
      expect(op2).toHaveBeenCalledTimes(2)
      expect(op2.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
      expect(op2.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should throw immediately on non-429 error', async () => {
      const session = createGeminiFallbackSession()
      const error = new Error('bad request')
      const operation = vi.fn().mockRejectedValue(error)

      await expect(session.execute(operation)).rejects.toThrow('bad request')
      expect(operation).toHaveBeenCalledTimes(1)
    })

    it('should throw if both primary retries and fallback fail', async () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()
      const operation = vi.fn().mockRejectedValue(rateLimitError)

      await expect(session.execute(operation)).rejects.toThrow('rate limited')
      expect(operation).toHaveBeenCalledTimes(2)
    })

    it('should throw when fallback exhausts its own retries after useFallback is set', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()

      const op1 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('ok')

      const p1 = session.execute(op1)
      await vi.advanceTimersByTimeAsync(1000)
      await p1

      const op2 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)

      const rejectExpectation = expect(session.execute(op2)).rejects.toThrow(
        'rate limited'
      )
      await vi.advanceTimersByTimeAsync(1000)
      await rejectExpectation

      expect(op2).toHaveBeenCalledTimes(2)
      for (const call of op2.mock.calls) {
        expect(call[0]).toEqual(
          expect.objectContaining({ modelId: 'gemini-2.0-flash' })
        )
      }
    })

    it('should throw immediately on non-429 error from fallback when useFallback is true', async () => {
      process.env.GEMINI_MAX_RETRIES = '0'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()

      const op1 = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('ok')
      await session.execute(op1)

      const nonRateLimitError = new Error('bad request')
      const op2 = vi.fn().mockRejectedValue(nonRateLimitError)

      await expect(session.execute(op2)).rejects.toThrow('bad request')
      expect(op2).toHaveBeenCalledTimes(1)
      expect(op2.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })

    it('should bail out of primary retries when a concurrent call already flipped useFallback', async () => {
      process.env.GEMINI_MAX_RETRIES = '1'
      const rateLimitError = Object.assign(new Error('rate limited'), {
        statusCode: 429
      })
      const session = createGeminiFallbackSession()

      const opA = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('A-fallback')

      const opB = vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce('B-fallback')

      const promiseA = session.execute(opA)
      const promiseB = session.execute(opB)

      await vi.advanceTimersByTimeAsync(1000)

      const [resultA, resultB] = await Promise.all([promiseA, promiseB])

      expect(resultA).toBe('A-fallback')
      expect(resultB).toBe('B-fallback')

      expect(opA).toHaveBeenCalledTimes(3)
      expect(opB).toHaveBeenCalledTimes(2)
      expect(opB.mock.calls[0][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.5-flash' })
      )
      expect(opB.mock.calls[1][0]).toEqual(
        expect.objectContaining({ modelId: 'gemini-2.0-flash' })
      )
    })
  })
})
