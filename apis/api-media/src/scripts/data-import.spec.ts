import { spawn } from 'child_process'
import fs, { promises as fsPromises } from 'fs'
import { createInterface } from 'readline'
import { createGunzip } from 'zlib'

import { type Mock, vi } from 'vitest'

import main, { preprocessSqlFile } from './data-import'

// Mock fs functions
vi.mock('fs', () => {
  const fsMock = {
    createReadStream: vi.fn().mockReturnValue({
      pipe: vi.fn().mockReturnThis(),
      on: vi.fn((event, handler) => {
        if (event === 'data') {
          // Simulate some data being read
          handler(Buffer.from('test data'))
        }
        return { pipe: vi.fn().mockReturnThis(), on: vi.fn() }
      })
    }),
    createWriteStream: vi.fn().mockReturnValue({
      write: vi.fn(),
      end: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === 'finish') {
          // Simulate write stream finishing
          setTimeout(() => handler(), 0)
        }
        return { write: vi.fn(), end: vi.fn(), on: vi.fn() }
      })
    }),
    promises: {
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
  }
  return { ...fsMock, default: fsMock }
})

// Mock stream
vi.mock('stream', () => ({
  Readable: {
    fromWeb: vi.fn().mockReturnValue({
      pipe: vi.fn().mockReturnThis()
    })
  }
}))

// Mock stream/promises
vi.mock('stream/promises', () => ({
  pipeline: vi.fn().mockImplementation((...args) => {
    // Simulate the pipeline completing successfully
    return Promise.resolve()
  })
}))

// Mock zlib
vi.mock('zlib', () => ({
  createGunzip: vi.fn().mockReturnValue({
    pipe: vi.fn().mockReturnThis()
  })
}))

// Mock readline
vi.mock('readline', () => ({
  createInterface: vi.fn().mockReturnValue({
    [Symbol.asyncIterator]: vi.fn().mockReturnValue({
      next: vi
        .fn()
        .mockResolvedValueOnce({
          value: 'CREATE TABLE test (id INT);',
          done: false
        })
        .mockResolvedValueOnce({
          value: 'CREATE PUBLICATION pub FOR ALL TABLES;',
          done: false
        })
        .mockResolvedValueOnce({
          value: 'INSERT INTO test VALUES (1);',
          done: false
        })
        .mockResolvedValueOnce({ done: true })
    })
  })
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
      if (closeHandler) {
        closeHandler(0) // Call with exit code 0 (success)
      }
    }, 10)

    return mockProcess
  })
}))

// Mock prisma client
vi.mock('../../../../libs/prisma/media/src/client', () => {
  const upsert = vi.fn().mockResolvedValue({ id: 1 })
  return {
    prisma: {
      importTimes: { upsert }
    }
  }
})

// Mock fetch function
global.fetch = vi.fn().mockResolvedValue({
  ok: true,
  status: 200,
  statusText: 'OK',
  headers: new Map([['content-length', '1000']]),
  body: {
    pipeThrough: vi.fn().mockReturnValue({
      getReader: vi.fn().mockReturnValue({
        read: vi.fn().mockResolvedValue({ done: true, value: new Uint8Array() })
      })
    })
  },
  text: vi.fn().mockResolvedValue('')
})

// Mock path.join
vi.mock('path', () => ({
  join: vi.fn().mockImplementation((...args) => args.join('/'))
}))

// Mock console and process.exit
vi.spyOn(console, 'log').mockImplementation(() => undefined)
vi.spyOn(console, 'error').mockImplementation(() => undefined)
vi.spyOn(console, 'warn').mockImplementation(() => undefined)
vi.spyOn(process, 'exit').mockImplementation(
  ((code?: number | string | null) => undefined) as any
)

describe('data-import script', () => {
  const originalEnv = process.env
  const originalCwd = process.cwd

  beforeEach(() => {
    vi.clearAllMocks()

    // Reset readline iterator so every test calling preprocessSqlFile gets fresh lines
    ;(createInterface as Mock).mockReturnValue({
      [Symbol.asyncIterator]: vi.fn().mockReturnValue({
        next: vi
          .fn()
          .mockResolvedValueOnce({
            value: 'CREATE TABLE test (id INT);',
            done: false
          })
          .mockResolvedValueOnce({
            value: 'CREATE PUBLICATION pub FOR ALL TABLES;',
            done: false
          })
          .mockResolvedValueOnce({
            value: 'INSERT INTO test VALUES (1);',
            done: false
          })
          .mockResolvedValueOnce({ done: true })
      })
    })

    // Mock process.cwd to return a known path
    process.cwd = vi.fn().mockReturnValue('/workspace')

    process.env = {
      ...originalEnv,
      DB_SEED_PATH: 'https://example.com/backups',
      PG_DATABASE_URL_MEDIA:
        'postgresql://postgres:postgres@localhost:5432/media?schema=public'
    }
    delete process.env.DB_BACKUP_JWT
    delete process.env.MEDIA_BACKUP_JWT
    delete process.env.DB_BACKUP_EMAIL
    delete process.env.MEDIA_BACKUP_EMAIL
    delete process.env.DB_BACKUP_PASSWORD
    delete process.env.MEDIA_BACKUP_PASSWORD
    delete process.env.DB_BACKUP_GATEWAY_URL
    delete process.env.MEDIA_BACKUP_GATEWAY_URL
    delete process.env.GATEWAY_URL
  })

  afterEach(() => {
    process.env = originalEnv
    process.cwd = originalCwd
  })

  it('should execute the complete import process', async () => {
    await main()

    // Verify directory was created
    expect(fsPromises.mkdir).toHaveBeenCalled()

    // Verify download was executed
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/backups/media-backup.sql.gz',
      expect.any(Object)
    )

    // Verify decompression was executed
    expect(createGunzip).toHaveBeenCalled()

    // Verify SQL file was preprocessed using streaming
    expect(fs.createReadStream).toHaveBeenCalled()
    expect(fs.createWriteStream).toHaveBeenCalled()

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
        'media',
        '-c',
        'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
      ]),
      expect.any(Object)
    )

    // Verify cleanup was performed
    expect(fsPromises.rm).toHaveBeenCalledTimes(1)
    expect(fsPromises.rm).toHaveBeenCalledWith(
      expect.stringMatching(/\/imports\/media-abc123$/),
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
      'https://r2.example.com/signed/media-backup.sql.gz?X-Amz-Signature=super-secret-sig'
    const mockFetch = global.fetch as Mock
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: vi.fn().mockResolvedValueOnce({
        data: {
          mediaDatabaseBackup: {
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
      'https://r2.example.com/signed/media-backup.sql.gz'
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

    expect(global.fetch).toHaveBeenNthCalledWith(
      1,
      'https://custom-mirror.example.com/snapshots/media-backup.sql.gz',
      expect.any(Object)
    )
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      'https://custom-mirror.example.com/snapshots/cloudflareImage-system-data.sql.gz',
      expect.any(Object)
    )
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it('should preserve leading and trailing whitespace in MEDIA_BACKUP_PASSWORD during Firebase sign-in', async () => {
    delete process.env.DB_SEED_PATH
    delete process.env.DB_BACKUP_JWT
    delete process.env.MEDIA_BACKUP_JWT
    delete process.env.DB_BACKUP_EMAIL
    delete process.env.DB_BACKUP_PASSWORD
    process.env.FIREBASE_API_KEY = 'firebase-key'
    process.env.MEDIA_BACKUP_EMAIL = 'dev@example.com'
    process.env.MEDIA_BACKUP_PASSWORD = '  padded-password  '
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
            mediaDatabaseBackup: {
              url: 'https://r2.example.com/signed/media-backup.sql.gz?sig=1',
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

  it.each(['DB_BACKUP_GATEWAY_URL', 'MEDIA_BACKUP_GATEWAY_URL', 'GATEWAY_URL'])(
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
          mediaDatabaseBackup: {
            url: 'https://r2.example.com/signed/media-backup.sql.gz?sig=1'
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
          mediaDatabaseBackup: {
            url: 'http://r2.example.com/signed/media-backup.sql.gz?sig=1'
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
    delete process.env.MEDIA_BACKUP_JWT
    delete process.env.MEDIA_BACKUP_EMAIL
    delete process.env.MEDIA_BACKUP_PASSWORD

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should throw an error if PG_DATABASE_URL_MEDIA is not set', async () => {
    delete process.env.PG_DATABASE_URL_MEDIA

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  it('should handle download errors', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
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
      expect.stringMatching(/\/imports\/media-abc123$/),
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
        if (closeHandler) {
          closeHandler(1) // Call with exit code 1 (failure)
        }
      }, 10)

      return mockProcess
    })

    await main()

    expect(console.error).toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(1)
  })

  describe('preprocessSqlFile', () => {
    it('should process SQL files using streaming and filter out CREATE PUBLICATION statements', async () => {
      // Mock createInterface to return lines including CREATE PUBLICATION statements
      const mockLines = [
        'CREATE TABLE test (id INT);',
        'CREATE PUBLICATION pub1 FOR ALL TABLES;',
        'INSERT INTO test VALUES (1);',
        'CREATE PUBLICATION pub2 FOR TABLE test;',
        'SELECT * FROM test;'
      ]

      const mockReadlineInterface = {
        [Symbol.asyncIterator]: vi.fn().mockReturnValue({
          next: vi
            .fn()
            .mockResolvedValueOnce({ value: mockLines[0], done: false })
            .mockResolvedValueOnce({ value: mockLines[1], done: false })
            .mockResolvedValueOnce({ value: mockLines[2], done: false })
            .mockResolvedValueOnce({ value: mockLines[3], done: false })
            .mockResolvedValueOnce({ value: mockLines[4], done: false })
            .mockResolvedValueOnce({ done: true })
        })
      }

      ;(createInterface as Mock).mockReturnValueOnce(mockReadlineInterface)

      const mockWriteStream: any = {
        write: vi.fn(),
        end: vi.fn(),
        on: vi.fn((event: string, handler: () => void) => {
          if (event === 'finish') {
            setTimeout(() => handler(), 0)
          }
          return mockWriteStream
        })
      }

      ;(fs.createWriteStream as Mock).mockReturnValueOnce(mockWriteStream)

      await preprocessSqlFile('/input/test.sql', '/output/test.sql')

      // Verify createInterface was called
      expect(createInterface).toHaveBeenCalled()

      // Verify write stream was created
      expect(fs.createWriteStream).toHaveBeenCalledWith('/output/test.sql')

      // Verify only non-publication statements were written
      expect(mockWriteStream.write).toHaveBeenCalledWith(
        'CREATE TABLE test (id INT);\n'
      )
      expect(mockWriteStream.write).toHaveBeenCalledWith(
        'INSERT INTO test VALUES (1);\n'
      )
      expect(mockWriteStream.write).toHaveBeenCalledWith(
        'SELECT * FROM test;\n'
      )

      // Verify CREATE PUBLICATION statements were NOT written
      expect(mockWriteStream.write).not.toHaveBeenCalledWith(
        'CREATE PUBLICATION pub1 FOR ALL TABLES;\n'
      )
      expect(mockWriteStream.write).not.toHaveBeenCalledWith(
        'CREATE PUBLICATION pub2 FOR TABLE test;\n'
      )

      // Verify stream was properly closed
      expect(mockWriteStream.end).toHaveBeenCalled()
    })
  })
})
