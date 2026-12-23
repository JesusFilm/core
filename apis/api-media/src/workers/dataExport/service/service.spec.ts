import { spawn } from 'child_process'
import { EventEmitter } from 'events'
import { createWriteStream, promises as fs } from 'fs'

import {
  CopyObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { Logger } from 'pino'
import { type Mock, vi } from 'vitest'

import { CLOUDFLARE_IMAGE_COPY_QUERY, service } from './service'

vi.mock('child_process', () => ({
  spawn: vi.fn()
}))

type CommandArgs = Record<string, unknown>

vi.mock('@aws-sdk/client-s3', () => {
  return {
    CopyObjectCommand: vi.fn(function (this: CommandArgs, args: CommandArgs) {
      Object.assign(this, args)
    }),
    HeadObjectCommand: vi.fn(function (this: CommandArgs, args: CommandArgs) {
      Object.assign(this, args)
    }),
    PutObjectCommand: vi.fn(function (this: CommandArgs, args: CommandArgs) {
      Object.assign(this, args)
    }),
    S3Client: vi.fn(function () {
      return { send: vi.fn().mockResolvedValue({}) }
    })
  }
})

vi.mock('stream/promises', () => ({
  pipeline: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('fs', () => {
  const fsMock = {
    promises: {
      mkdir: vi.fn().mockResolvedValue(undefined),
      readFile: vi.fn().mockResolvedValue(Buffer.from('test')),
      unlink: vi.fn().mockResolvedValue(undefined),
      stat: vi.fn().mockResolvedValue({ size: 100 })
    },
    createReadStream: vi.fn().mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('-- sql\n')
      }
    }),
    createWriteStream: vi.fn().mockImplementation(() => {
      const stream = new EventEmitter() as EventEmitter & {
        writableFinished: boolean
        destroy: Mock
      }
      stream.writableFinished = true
      stream.destroy = vi.fn()
      return stream
    })
  }
  return { ...fsMock, default: fsMock }
})

vi.mock('zlib', () => ({
  createGzip: vi.fn().mockReturnValue({ pipe: vi.fn() })
}))

function createMockChildProcess(exitCode: number) {
  const emitter = new EventEmitter() as EventEmitter & {
    pid: number
    stderr: EventEmitter
    stdout: { pipe: Mock; unpipe: Mock; destroy: Mock }
    kill: Mock
  }
  emitter.pid = 12345
  emitter.stderr = new EventEmitter()
  emitter.stdout = { pipe: vi.fn(), unpipe: vi.fn(), destroy: vi.fn() }
  emitter.kill = vi.fn(() => {
    setTimeout(() => {
      emitter.emit('close', null, 'SIGTERM')
    }, 5)
    return true
  })
  setTimeout(() => {
    emitter.emit('close', exitCode)
  }, 5)
  return emitter
}

// Written out rather than imported from the service, so dropping a table from
// its exclusion list fails this spec instead of silently exporting the rows.
const EXPECTED_EXCLUDED_TABLE_PATTERNS = [
  'public."CloudflareImage"',
  'public."MuxVideo"',
  'public."CloudflareR2"',
  'public."UserMediaRole"',
  'public."MuxSubtitleTrack"',
  'public."VideoVariantUpload"',
  'public."VideoVariantReconciliation"',
  'public."Playlist"',
  'public."PlaylistItem"',
  'public."UserMediaProfile"',
  'public."_UserMediaProfileToVideo"',
  'public."ShortLink"',
  'public."ShortLinkCampaign"',
  'public."_ShortLinkToShortLinkCampaign"',
  'public."ShortLinkGlobalSlug"',
  'public."ShortLinkDestinationHistory"',
  'public."ShortLinkBlocklistDomain"'
]

describe('dataExport service', () => {
  let logger: Partial<Logger>
  let mockSpawn: Mock
  let mockS3Send: Mock
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()

    process.env = {
      ...originalEnv,
      CLOUDFLARE_R2_ENDPOINT: 'https://test.r2.dev',
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'test-access-key',
      CLOUDFLARE_R2_SECRET: 'test-secret',
      CLOUDFLARE_R2_BUCKET: 'public-media-bucket',
      CLOUDFLARE_R2_BACKUPS_BUCKET: 'private-backups-bucket',
      PG_DATABASE_URL_MEDIA: 'postgres://user:pass@localhost:5432/media'
    }
    delete process.env.CLOUDFLARE_R2_BACKUPS_ENDPOINT
    delete process.env.CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID
    delete process.env.CLOUDFLARE_R2_BACKUPS_SECRET

    logger = {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      child: vi.fn().mockReturnValue({
        info: vi.fn(),
        error: vi.fn(),
        warn: vi.fn()
      })
    }

    mockSpawn = spawn as Mock
    mockSpawn.mockImplementation(() => createMockChildProcess(0))

    mockS3Send = vi.fn().mockResolvedValue({})
    vi.mocked(S3Client).mockImplementation(function () {
      return { send: mockS3Send } as unknown as S3Client
    })
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('exports pre-data, sanitized data with quoted exclusions, catalog CloudflareImages, and post-data to the private backups bucket', async () => {
    await service(logger as Logger)

    const dumpCalls = mockSpawn.mock.calls.filter(
      ([command]) => command === 'pg_dump'
    )
    expect(dumpCalls).toHaveLength(1)
    const dataDumpArgs: string[] = dumpCalls[0][1]
    expect(dataDumpArgs).toEqual(
      expect.arrayContaining([
        '-F',
        'c',
        '--inserts',
        '--no-publications',
        '--no-subscriptions'
      ])
    )
    expect(dataDumpArgs.join(' ')).not.toContain('--section')
    const excludedTablePatterns = dataDumpArgs.filter(
      (_, index) => dataDumpArgs[index - 1] === '--exclude-table-data'
    )
    expect(excludedTablePatterns.sort()).toEqual(
      [...EXPECTED_EXCLUDED_TABLE_PATTERNS].sort()
    )

    expect(mockSpawn).toHaveBeenCalledWith(
      'psql',
      expect.arrayContaining([
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        CLOUDFLARE_IMAGE_COPY_QUERY
      ]),
      expect.anything()
    )

    const archiveFile = dataDumpArgs[dataDumpArgs.indexOf('-f') + 1]
    for (const section of ['pre-data', 'data', 'post-data']) {
      expect(mockSpawn).toHaveBeenCalledWith(
        'pg_restore',
        expect.arrayContaining([
          `--section=${section}`,
          '--no-owner',
          '--no-privileges',
          '--no-publications',
          '--no-subscriptions',
          archiveFile
        ]),
        expect.anything()
      )
    }

    expect(PutObjectCommand).toHaveBeenCalledTimes(1)
    expect(PutObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz',
        ContentType: 'application/gzip'
      })
    )

    expect(fs.unlink).toHaveBeenCalled()
  }, 10000)

  it('refuses to run when CLOUDFLARE_R2_BACKUPS_BUCKET is missing instead of falling back to the public bucket', async () => {
    delete process.env.CLOUDFLARE_R2_BACKUPS_BUCKET

    await expect(service(logger as Logger)).rejects.toThrow(
      'Missing CLOUDFLARE_R2_BACKUPS_BUCKET'
    )
    expect(mockSpawn).not.toHaveBeenCalled()
    expect(PutObjectCommand).not.toHaveBeenCalled()
  })

  it('handles pg_dump failure and still cleans up temporary files', async () => {
    mockSpawn.mockImplementationOnce(() => createMockChildProcess(1))

    await expect(service(logger as Logger)).rejects.toThrow(
      'pg_dump process exited with code 1'
    )
    expect(fs.unlink).toHaveBeenCalled()
  })

  it('does not upload when extracting a section from the archive fails', async () => {
    mockSpawn.mockImplementation((command) =>
      createMockChildProcess(command === 'pg_restore' ? 1 : 0)
    )

    await expect(service(logger as Logger)).rejects.toThrow(
      'pg_restore process exited with code 1'
    )
    expect(PutObjectCommand).not.toHaveBeenCalled()
    expect(fs.unlink).toHaveBeenCalled()
  })

  it('terminates psql and waits for it to close when writing the CloudflareImage export fails', async () => {
    const psqlProcess = new EventEmitter() as EventEmitter & {
      pid: number
      stderr: EventEmitter
      stdout: { pipe: Mock; unpipe: Mock; destroy: Mock }
      kill: Mock
    }
    psqlProcess.pid = 4242
    psqlProcess.stderr = new EventEmitter()
    psqlProcess.stdout = {
      pipe: vi.fn(),
      unpipe: vi.fn(),
      destroy: vi.fn()
    }
    psqlProcess.kill = vi.fn().mockReturnValue(true)

    const failingStream = new EventEmitter() as EventEmitter & {
      writableFinished: boolean
      destroy: Mock
    }
    failingStream.writableFinished = false
    failingStream.destroy = vi.fn()

    vi.mocked(createWriteStream).mockReturnValueOnce(
      failingStream as unknown as ReturnType<typeof createWriteStream>
    )

    mockSpawn
      .mockImplementationOnce(() => createMockChildProcess(0))
      .mockImplementationOnce(() => psqlProcess)

    let rejectedError: unknown = null
    const exportPromise = service(logger as Logger).catch((err) => {
      rejectedError = err
    })

    await vi.waitFor(() => {
      expect(psqlProcess.stdout.pipe).toHaveBeenCalledWith(failingStream)
    })

    failingStream.emit('error', new Error('ENOSPC: no space left on device'))

    await vi.waitFor(() => {
      expect(psqlProcess.kill).toHaveBeenCalledWith('SIGTERM')
    })
    expect(psqlProcess.stdout.unpipe).toHaveBeenCalledWith(failingStream)
    expect(psqlProcess.stdout.destroy).toHaveBeenCalled()
    expect(failingStream.destroy).toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))
    expect(rejectedError).toBeNull()

    psqlProcess.emit('close', null, 'SIGTERM')
    await exportPromise

    expect(rejectedError).toBeInstanceOf(Error)
    expect((rejectedError as Error).message).toBe(
      'ENOSPC: no space left on device'
    )
    expect(fs.unlink).toHaveBeenCalled()
  })

  it('backs up existing file in the private backups bucket before uploading', async () => {
    mockS3Send.mockImplementation((command) => {
      if (command instanceof HeadObjectCommand) {
        return Promise.resolve({ ETag: 'test-etag' })
      }
      return Promise.resolve({})
    })

    await service(logger as Logger)

    expect(HeadObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz'
      })
    )
    expect(CopyObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        CopySource: 'private-backups-bucket/backups/media-backup.sql.gz',
        Key: 'backups/media-backup.sql.gz.bak'
      })
    )
    expect(PutObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz'
      })
    )
  })

  it('skips .bak copy when no previous backup exists in R2', async () => {
    mockS3Send.mockImplementation((command) => {
      if (command instanceof HeadObjectCommand) {
        return Promise.reject(new Error('NotFound'))
      }
      return Promise.resolve({})
    })

    await service(logger as Logger)

    expect(CopyObjectCommand).not.toHaveBeenCalled()
    expect(PutObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz'
      })
    )
  })
})
