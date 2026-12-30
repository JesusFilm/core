import { generateKeyPairSync } from 'node:crypto'

import { prismaMock } from '../../test/prismaMock'
import { logger } from '../logger'

import { mediaRuntime } from './mcpMediaRuntime'
import { createUploadExecutor } from './mcpMediaUploadExecution'
import { createUploadLifecycle } from './mcpMediaUploadLifecycle'

vi.mock('../logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('./mcpMediaUploadExecution', () => ({
  createUploadExecutor: vi.fn()
}))
vi.mock('./mcpMediaUploadLifecycle', () => ({
  createUploadLifecycle: vi.fn(),
  uploadObserver: vi.fn()
}))
vi.mock('./mcpMediaMutations', () => ({
  createMediaMutationGuard: vi.fn(() => ({
    plugin: {},
    run: vi.fn(),
    recover: vi.fn(async () => undefined)
  }))
}))

const executionRecover = vi.fn(async () => undefined)

const env = {
  MCP_MEDIA_ENABLED: 'true',
  MCP_READ_ISSUER: 'http://127.0.0.1:4011',
  MCP_READ_GATEWAY_AUDIENCE: 'http://127.0.0.1:4000/mcp/reads',
  MCP_READ_ENVIRONMENT: 'local',
  MCP_READ_PUBLIC_KEY: JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
      format: 'jwk'
    })
  ),
  MEDIA_MCP_INTERNAL_SECRET: 'synthetic-internal-secret-32-characters',
  MEDIA_MCP_AUTHORITY_SECRET: 'synthetic-authority-secret-32-characters',
  MCP_READ_AUTHORITY_URL: 'http://127.0.0.1:4011',
  MCP_PERMISSION_MEDIA_SECRET: 'synthetic-mutation-secret-32-characters',
  CLOUDFLARE_IMAGE_ACCOUNT: 'synthetic-account'
}

function initialize(scheduleBackgroundWork: (work: () => void) => void) {
  const runtime = mediaRuntime(env, {
    media: prismaMock,
    scheduleBackgroundWork
  })
  const plugin = runtime.plugins.at(-1)!
  if ('onPluginInit' in plugin) plugin.onPluginInit!({} as never)
}

describe('media runtime upload reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(createUploadExecutor).mockReturnValue({
      recover: executionRecover
    } as unknown as ReturnType<typeof createUploadExecutor>)
  })

  it('logs scheduler failures without error contents and preserves startup failure', () => {
    vi.mocked(createUploadLifecycle).mockReturnValue({ recover: vi.fn() })
    const failure = new Error(
      'alice record-id signed-url provider-payload secret'
    )

    expect(() =>
      initialize(() => {
        throw failure
      })
    ).toThrow(failure)
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_media_background_schedule_failed'
    })
  })

  it('logs a failed pass without error contents and runs the next scheduled pass', async () => {
    const recover = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('alice record-id https://upload.example/?secret=synthetic')
      )
      .mockResolvedValue(undefined)
    vi.mocked(createUploadLifecycle).mockReturnValue({ recover })
    const schedule = vi.fn<(work: () => void) => void>()
    initialize(schedule)
    const work = schedule.mock.calls[0][0]

    work()
    await Promise.resolve()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_media_upload_reconciliation_failed',
      phase: 'recover'
    })
    work()
    await Promise.resolve()
    expect(recover).toHaveBeenCalledTimes(2)
    expect(executionRecover).toHaveBeenCalledTimes(2)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('logs a failed executor sweep separately and runs the next scheduled pass', async () => {
    const recover = vi.fn(async () => undefined)
    vi.mocked(createUploadLifecycle).mockReturnValue({ recover })
    executionRecover.mockRejectedValueOnce(
      new Error(
        'private-actor private-record private-key https://upload.example/?secret=synthetic private-payload raw-error'
      )
    )
    const schedule = vi.fn<(work: () => void) => void>()
    initialize(schedule)
    const work = schedule.mock.calls[0][0]

    work()
    await Promise.resolve()

    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp_media_upload_execution_reconciliation_failed',
      phase: 'recover'
    })
    work()
    await Promise.resolve()
    expect(executionRecover).toHaveBeenCalledTimes(2)
    expect(recover).toHaveBeenCalledTimes(2)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})
