import { spawn } from 'child_process'
import { createReadStream, createWriteStream, promises as fsPromises } from 'fs'
import { pipeline } from 'stream/promises'
import { createGzip } from 'zlib'

import {
  CopyObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { Logger } from 'pino'
import { Mock, vi } from 'vitest'

import { service } from './service'

vi.mock('fs', () => ({
  createReadStream: vi.fn().mockReturnValue({
    pipe: vi.fn().mockReturnThis()
  }),
  createWriteStream: vi.fn().mockReturnValue({
    on: vi.fn(),
    once: vi.fn()
  }),
  promises: {
    mkdir: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn().mockResolvedValue(Buffer.from('test'))
  }
}))

vi.mock('zlib', () => ({
  createGzip: vi.fn().mockReturnValue({
    pipe: vi.fn().mockReturnThis()
  })
}))

vi.mock('stream/promises', () => ({
  pipeline: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('child_process', () => ({
  spawn: vi.fn().mockImplementation(() => {
    const mockProcess = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn()
    }

    setTimeout(() => {
      const closeHandler = mockProcess.on.mock.calls.find(
        (call) => call[0] === 'close'
      )?.[1]
      if (closeHandler == null)
        throw new Error('close handler was not registered')
      closeHandler(0)
    }, 10)

    return mockProcess
  })
}))

vi.mock('@aws-sdk/client-s3', () => {
  const mockSend = vi.fn().mockImplementation((command) => {
    if (command.constructor.name === 'HeadObjectCommand') {
      throw new Error('NotFound')
    }
    return {}
  })
  const MockS3Client = vi.fn(function () {
    return { send: mockSend }
  })
  return {
    S3Client: MockS3Client,
    HeadObjectCommand: vi.fn(function (params) {
      return { constructor: { name: 'HeadObjectCommand' }, ...params }
    }),
    CopyObjectCommand: vi.fn(function (params) {
      return { constructor: { name: 'CopyObjectCommand' }, ...params }
    }),
    PutObjectCommand: vi.fn(function (params) {
      return { constructor: { name: 'PutObjectCommand' }, ...params }
    })
  }
})

describe('Database Export Service', () => {
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = {
      ...originalEnv,
      PG_DATABASE_URL_LANGUAGES:
        'postgresql://postgres:postgres@localhost:5432/languages?schema=public',
      CLOUDFLARE_R2_ENDPOINT: 'https://test.r2.cloudflarestorage.com',
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'test-key',
      CLOUDFLARE_R2_SECRET: 'test-secret',
      CLOUDFLARE_R2_BUCKET: 'public-media-bucket',
      CLOUDFLARE_R2_BACKUPS_BUCKET: 'core-developer'
    }
    delete process.env.CLOUDFLARE_R2_BACKUPS_ENDPOINT
    delete process.env.CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID
    delete process.env.CLOUDFLARE_R2_BACKUPS_SECRET
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('should export database with UserLanguageRole data excluded and upload to the private backups bucket', async () => {
    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await service(mockLogger)

    expect(fsPromises.mkdir).toHaveBeenCalledWith(
      expect.stringContaining('exports'),
      { recursive: true }
    )

    // Written out rather than imported from the service, so dropping the table
    // from its exclusion list fails this spec.
    const expectedExcludeArgs = [
      '--exclude-table-data',
      'public."UserLanguageRole"'
    ]

    expect(spawn).toHaveBeenCalledWith(
      'pg_dump',
      expect.arrayContaining([
        '-h',
        'localhost',
        '-p',
        '5432',
        '-U',
        'postgres',
        '-d',
        'languages',
        '--no-owner',
        '--no-privileges',
        '--no-publications',
        '--no-subscriptions',
        ...expectedExcludeArgs,
        '-f',
        expect.stringContaining('languages-backup.sql')
      ]),
      expect.objectContaining({
        env: expect.objectContaining({
          PGPASSWORD: 'postgres'
        })
      })
    )

    expect(createReadStream).toHaveBeenCalledWith(
      expect.stringContaining('languages-backup.sql')
    )
    expect(createWriteStream).toHaveBeenCalledWith(
      expect.stringContaining('languages-backup.sql.gz')
    )
    expect(createGzip).toHaveBeenCalled()
    expect(pipeline).toHaveBeenCalled()

    expect(S3Client).toHaveBeenCalledWith({
      region: 'auto',
      endpoint: process.env.CLOUDFLARE_R2_ENDPOINT,
      credentials: {
        accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.CLOUDFLARE_R2_SECRET
      }
    })

    expect(fsPromises.readFile).toHaveBeenCalledWith(
      expect.stringContaining('languages-backup.sql.gz')
    )
    expect(PutObjectCommand).toHaveBeenCalledWith({
      Bucket: 'core-developer',
      Key: 'backups/languages-backup.sql.gz',
      Body: expect.any(Buffer),
      ContentType: 'application/gzip'
    })

    expect(fsPromises.unlink).toHaveBeenCalledWith(
      expect.stringContaining('languages-backup.sql')
    )
    expect(fsPromises.unlink).toHaveBeenCalledWith(
      expect.stringContaining('languages-backup.sql.gz')
    )
  })

  it('should create backup of existing file in the private backups bucket', async () => {
    const mockSend = vi.fn().mockImplementation((command) => {
      if (command.constructor.name === 'HeadObjectCommand') {
        return {}
      }
      return {}
    })
    ;(S3Client as Mock).mockImplementation(function () {
      return { send: mockSend }
    })

    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await service(mockLogger)

    expect(CopyObjectCommand).toHaveBeenCalledWith({
      Bucket: 'core-developer',
      CopySource: 'core-developer/backups/languages-backup.sql.gz',
      Key: 'backups/languages-backup.sql.gz.bak'
    })
  })

  it('should throw an error if database URL is not set', async () => {
    delete process.env.PG_DATABASE_URL_LANGUAGES

    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await expect(service(mockLogger)).rejects.toThrow(
      'Missing PG_DATABASE_URL_LANGUAGES'
    )
  })

  it('should throw an error if R2 credentials are not set', async () => {
    delete process.env.CLOUDFLARE_R2_ENDPOINT
    delete process.env.CLOUDFLARE_R2_ACCESS_KEY_ID
    delete process.env.CLOUDFLARE_R2_SECRET

    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await expect(service(mockLogger)).rejects.toThrow(
      'Missing CLOUDFLARE_R2_BACKUPS_ENDPOINT or CLOUDFLARE_R2_ENDPOINT'
    )
  })

  it('should throw an error if CLOUDFLARE_R2_BACKUPS_BUCKET is not set instead of falling back to the public bucket', async () => {
    delete process.env.CLOUDFLARE_R2_BACKUPS_BUCKET

    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await expect(service(mockLogger)).rejects.toThrow(
      'Missing CLOUDFLARE_R2_BACKUPS_BUCKET'
    )
    expect(spawn).not.toHaveBeenCalled()
    expect(PutObjectCommand).not.toHaveBeenCalled()
  })

  it('should prefer backup-specific R2 credential overrides when configured', async () => {
    process.env.CLOUDFLARE_R2_BACKUPS_ENDPOINT =
      'https://backups.r2.cloudflarestorage.com'
    process.env.CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID = 'backups-key'
    process.env.CLOUDFLARE_R2_BACKUPS_SECRET = 'backups-secret'

    const mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      child: vi.fn().mockReturnThis()
    } as unknown as Logger

    await service(mockLogger)

    expect(S3Client).toHaveBeenCalledWith({
      region: 'auto',
      endpoint: 'https://backups.r2.cloudflarestorage.com',
      credentials: {
        accessKeyId: 'backups-key',
        secretAccessKey: 'backups-secret'
      }
    })
  })
})
