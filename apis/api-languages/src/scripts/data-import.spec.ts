import { spawn } from 'child_process'
import { promises as fsPromises } from 'fs'
import { createGunzip } from 'zlib'

import { Mock, vi } from 'vitest'

import main from './data-import'

// Mock fs functions
vi.mock('fs', () => {
  const createReadStream = vi.fn().mockReturnValue({
    pipe: vi.fn().mockReturnThis()
  })
  const createWriteStream = vi.fn().mockReturnValue({
    write: vi.fn(),
    end: vi.fn()
  })
  const promises = {
    mkdir: vi.fn().mockResolvedValue(undefined),
    mkdtemp: vi.fn((prefix: string) => Promise.resolve(`${prefix}abc123`)),
    rm: vi.fn().mockResolvedValue(undefined),
    access: vi.fn().mockResolvedValue(undefined),
    stat: vi.fn().mockResolvedValue({ size: 1000 }),
    readFile: vi
      .fn()
      .mockResolvedValue('CREATE PUBLICATION bq_publication FOR ALL TABLES;'),
    writeFile: vi.fn().mockResolvedValue(undefined)
  }
  return {
    default: { createReadStream, createWriteStream, promises },
    createReadStream,
    createWriteStream,
    promises
  }
})

// Mock zlib
vi.mock('zlib', () => ({
  createGunzip: vi.fn().mockReturnValue({
    pipe: vi.fn().mockReturnThis()
  })
}))

// Mock stream/promises
vi.mock('stream/promises', () => ({
  pipeline: vi.fn().mockResolvedValue(undefined)
}))

// Mock child_process
vi.mock('child_process', () => ({
  spawn: vi.fn().mockImplementation(() => {
    const mockProcess = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn()
    }

    // Simulate successful completion
    setTimeout(() => {
      const closeHandler = mockProcess.on.mock.calls.find(
        (call) => call[0] === 'close'
      )?.[1]
      if (closeHandler == null)
        throw new Error('close handler was not registered')
      closeHandler(0) // Call with exit code 0 (success)
    }, 10)

    return mockProcess
  })
}))

// Mock prisma client
vi.mock('../../../../libs/prisma/languages/src/client', () => {
  const upsert = vi.fn().mockResolvedValue({ id: 1 })
  return {
    prisma: {
      importTimes: { upsert }
    }
  }
})

// Mock fetch
global.fetch = vi.fn().mockResolvedValue({
  ok: true,
  body: {
    getReader: vi.fn()
  }
})

// Mock console and process.exit
vi.spyOn(console, 'log').mockImplementation(() => undefined)
vi.spyOn(console, 'error').mockImplementation(() => undefined)
vi.spyOn(console, 'warn').mockImplementation(() => undefined)
vi.spyOn(process, 'exit').mockImplementation(
  ((code?: number | string | null) => undefined) as any
)

// Mock stream
vi.mock('stream', () => ({
  Readable: {
    fromWeb: vi.fn().mockReturnValue({
      pipe: vi.fn().mockReturnThis()
    })
  }
}))

describe('data-import script', () => {
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = {
      ...originalEnv,
      DB_SEED_PATH: 'https://example.com/backups',
      PG_DATABASE_URL_LANGUAGES:
        'postgresql://postgres:postgres@localhost:5432/languages?schema=public'
    }
    delete process.env.DB_BACKUP_JWT
    delete process.env.DB_BACKUP_EMAIL
    delete process.env.DB_BACKUP_PASSWORD
    delete process.env.DB_BACKUP_GATEWAY_URL
    delete process.env.GATEWAY_URL
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('should execute the complete import process', async () => {
    await main()

    // Verify directory was created
    expect(fsPromises.mkdir).toHaveBeenCalled()

    // Verify download was executed
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/backups/languages-backup.sql.gz',
      expect.any(Object)
    )

    // Verify decompression was executed
    expect(createGunzip).toHaveBeenCalled()

    // Verify SQL file was preprocessed
    expect(fsPromises.readFile).toHaveBeenCalled()
    expect(fsPromises.writeFile).toHaveBeenCalled()

    // Verify psql command was executed with the preprocessed file
    expect(spawn).toHaveBeenCalledWith(
      'psql',
      expect.arrayContaining([
        '-h',
        'localhost',
        '-p',
        '5432',
        '-U',
        'postgres',
        '-d',
        'languages',
        '-c',
        'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
      ]),
      expect.any(Object)
    )

    // Verify cleanup was performed
    expect(fsPromises.rm).toHaveBeenCalledTimes(1)
    expect(fsPromises.rm).toHaveBeenCalledWith(
      expect.stringMatching(/\/imports\/languages-abc123$/),
      { recursive: true, force: true }
    )

    // Verify process exit
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it('should fetch a presigned backup URL from api-gateway when DB_BACKUP_JWT is set and redact query params in logs', async () => {
    delete process.env.DB_SEED_PATH
    process.env.DB_BACKUP_JWT = 'test-firebase-jwt'
    process.env.DB_BACKUP_GATEWAY_URL = 'https://gateway.example.com/'

    const signedUrl =
      'https://r2.example.com/signed/languages-backup.sql.gz?X-Amz-Signature=super-secret-sig'
    const mockFetch = global.fetch as Mock
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: vi.fn().mockResolvedValueOnce({
        data: {
          languagesDatabaseBackup: {
            url: signedUrl,
            expiresAt: '2026-12-21T12:00:00.000Z',
            size: 1000,
            lastModified: '2026-12-21T00:05:00.000Z'
          }
        }
      })
    })

    await main()

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'https://gateway.example.com/',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'JWT test-firebase-jwt'
        })
      })
    )
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      signedUrl,
      expect.objectContaining({ redirect: 'error' })
    )
    const loggedLines = (console.log as Mock).mock.calls
      .flat()
      .map(String)
      .join('\n')
    expect(loggedLines).toContain(
      'https://r2.example.com/signed/languages-backup.sql.gz'
    )
    expect(loggedLines).not.toContain('super-secret-sig')
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it('should prefer explicit DB_SEED_PATH over gateway credentials when both are set', async () => {
    process.env.DB_SEED_PATH = 'https://custom-mirror.example.com/snapshots'
    process.env.DB_BACKUP_JWT = 'expired-or-unused-jwt'
    process.env.FIREBASE_API_KEY = 'firebase-key'
    process.env.DB_BACKUP_EMAIL = 'dev@example.com'
    process.env.DB_BACKUP_PASSWORD = 'password'

    await main()

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch).toHaveBeenCalledWith(
      'https://custom-mirror.example.com/snapshots/languages-backup.sql.gz',
      expect.any(Object)
    )
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it('should preserve leading and trailing whitespace in DB_BACKUP_PASSWORD during Firebase sign-in', async () => {
    delete process.env.DB_SEED_PATH
    delete process.env.DB_BACKUP_JWT
    process.env.FIREBASE_API_KEY = 'firebase-key'
    process.env.DB_BACKUP_EMAIL = 'dev@example.com'
    process.env.DB_BACKUP_PASSWORD = '  padded-password  '
    process.env.DB_BACKUP_GATEWAY_URL = 'https://gateway.example.com/'

    const mockFetch = global.fetch as Mock
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: vi.fn().mockResolvedValueOnce({ idToken: 'signed-in-jwt' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: vi.fn().mockResolvedValueOnce({
          data: {
            languagesDatabaseBackup: {
              url: 'https://r2.example.com/signed/languages-backup.sql.gz?sig=1',
              expiresAt: '2026-12-21T12:00:00.000Z',
              size: 1000,
              lastModified: '2026-12-21T00:05:00.000Z'
            }
          }
        })
      })

    await main()

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=firebase-key',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'dev@example.com',
          password: '  padded-password  ',
          returnSecureToken: true
        })
      })
    )
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it.each(['DB_BACKUP_GATEWAY_URL', 'GATEWAY_URL'])(
    'should refuse to send the backup JWT when %s is a remote http URL',
    async (gatewayEnv) => {
      delete process.env.DB_SEED_PATH
      process.env.DB_BACKUP_JWT = 'test-firebase-jwt'
      process.env[gatewayEnv] = 'http://gateway.example.com/'

      await main()

      expect(global.fetch).not.toHaveBeenCalled()
      expect(spawn).not.toHaveBeenCalled()
      expect(process.exit).toHaveBeenCalledWith(1)
    }
  )

  it.each([
    'http://localhost:4000/',
    'http://127.0.0.1:4000/',
    'http://[::1]:4000/'
  ])('should allow the loopback http gateway %s', async (gatewayUrl) => {
    delete process.env.DB_SEED_PATH
    process.env.DB_BACKUP_JWT = 'test-firebase-jwt'
    process.env.DB_BACKUP_GATEWAY_URL = gatewayUrl
    ;(global.fetch as Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: vi.fn().mockResolvedValueOnce({
        data: {
          languagesDatabaseBackup: {
            url: 'https://r2.example.com/signed/languages-backup.sql.gz?sig=1'
          }
        }
      })
    })

    await main()

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      gatewayUrl,
      expect.any(Object)
    )
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it('should refuse to download a backup from a remote http URL', async () => {
    delete process.env.DB_SEED_PATH
    process.env.DB_BACKUP_JWT = 'test-firebase-jwt'
    process.env.DB_BACKUP_GATEWAY_URL = 'https://gateway.example.com/'
    ;(global.fetch as Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: vi.fn().mockResolvedValueOnce({
        data: {
          languagesDatabaseBackup: {
            url: 'http://r2.example.com/signed/languages-backup.sql.gz?sig=1'
          }
        }
      })
    })

    await main()

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(spawn).not.toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should throw an error if neither auth credentials nor DB_SEED_PATH are set', async () => {
    delete process.env.DB_SEED_PATH
    delete process.env.DB_BACKUP_JWT
    delete process.env.DB_BACKUP_EMAIL
    delete process.env.DB_BACKUP_PASSWORD

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should throw an error if PG_DATABASE_URL_LANGUAGES is not set', async () => {
    delete process.env.PG_DATABASE_URL_LANGUAGES

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should handle download errors', async () => {
    ;(global.fetch as Mock).mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: vi.fn().mockResolvedValueOnce('File not found')
    })

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should remove its staging directory when the import fails', async () => {
    ;(global.fetch as Mock).mockRejectedValueOnce(new Error('network down'))

    await main()

    expect(fsPromises.rm).toHaveBeenCalledWith(
      expect.stringMatching(/\/imports\/languages-abc123$/),
      { recursive: true, force: true }
    )
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should handle psql process errors', async () => {
    ;(spawn as Mock).mockImplementationOnce(() => {
      const mockProcess = {
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn()
      }

      // Simulate failure
      setTimeout(() => {
        const closeHandler = mockProcess.on.mock.calls.find(
          (call) => call[0] === 'close'
        )?.[1]
        if (closeHandler == null)
          throw new Error('close handler was not registered')
        closeHandler(1) // Call with exit code 1 (failure)
      }, 10)

      return mockProcess
    })

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })
})
