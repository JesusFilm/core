import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { type Mock, vi } from 'vitest'

import { MediaRole } from '@core/prisma/media/client'
import { graphql } from '@core/shared/gql'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { usersPrismaMock } from '../../../test/usersPrismaMock'

type CommandArgs = Record<string, unknown>

const mockS3Send = vi.fn()

vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: vi.fn(function (this: CommandArgs, args: CommandArgs) {
    Object.assign(this, args)
  }),
  HeadObjectCommand: vi.fn(function (this: CommandArgs, args: CommandArgs) {
    Object.assign(this, args)
  }),
  S3Client: vi.fn(function () {
    return { send: mockS3Send }
  })
}))

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi
    .fn()
    .mockResolvedValue(
      'https://r2.example.com/backups/media-backup.sql.gz?sig=1'
    )
}))

describe('backup', () => {
  const originalEnv = process.env
  const publicClient = getClient()
  const authClient = getClient({
    headers: {
      authorization: 'token'
    }
  })

  const MEDIA_DATABASE_BACKUP_QUERY = graphql(`
    query MediaDatabaseBackup {
      mediaDatabaseBackup {
        url
        expiresAt
        size
        lastModified
      }
    }
  `)

  const LANGUAGES_DATABASE_BACKUP_QUERY = graphql(`
    query LanguagesDatabaseBackup {
      languagesDatabaseBackup {
        url
        expiresAt
        size
        lastModified
      }
    }
  `)

  function setRoles(roles: MediaRole[]): void {
    ;(prismaMock.userMediaRole.findUnique as Mock).mockResolvedValue({
      id: 'role-id',
      userId: 'testUserId',
      roles,
      createdAt: new Date(),
      updatedAt: new Date()
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = {
      ...originalEnv,
      CLOUDFLARE_R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      CLOUDFLARE_R2_ACCESS_KEY_ID: 'access-key',
      CLOUDFLARE_R2_SECRET: 'secret-key',
      CLOUDFLARE_R2_BUCKET: 'public-media-bucket',
      CLOUDFLARE_R2_BACKUPS_BUCKET: 'private-backups-bucket'
    }
    delete process.env.CLOUDFLARE_R2_BACKUPS_ENDPOINT
    delete process.env.CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID
    delete process.env.CLOUDFLARE_R2_BACKUPS_SECRET
    ;(usersPrismaMock.user.findUnique as Mock).mockResolvedValue({
      superAdmin: false
    })
    mockS3Send.mockResolvedValue({
      ContentLength: 123456,
      LastModified: new Date('2026-12-21T00:05:00.000Z')
    })
    vi.mocked(S3Client).mockImplementation(function () {
      return { send: mockS3Send } as unknown as S3Client
    })
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('returns presigned backup download details for a user with the developer role', async () => {
    setRoles([MediaRole.developer])

    const result = await authClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })

    expect(HeadObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz'
      })
    )
    expect(getSignedUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/media-backup.sql.gz'
      }),
      { expiresIn: 900 }
    )
    expect(result).toHaveProperty(
      'data.mediaDatabaseBackup.url',
      'https://r2.example.com/backups/media-backup.sql.gz?sig=1'
    )
    expect(result).toHaveProperty('data.mediaDatabaseBackup.size', 123456)
    expect(result).toHaveProperty(
      'data.mediaDatabaseBackup.lastModified',
      '2026-12-21T00:05:00.000Z'
    )
    expect(result).toHaveProperty('data.mediaDatabaseBackup.expiresAt')
  })

  it('allows superAdmin without the developer media role', async () => {
    setRoles([])
    ;(usersPrismaMock.user.findUnique as Mock).mockResolvedValue({
      superAdmin: true
    })

    const result = await authClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })

    expect(result).toHaveProperty(
      'data.mediaDatabaseBackup.url',
      'https://r2.example.com/backups/media-backup.sql.gz?sig=1'
    )
  })

  it('rejects authenticated users without developer or superAdmin access', async () => {
    setRoles([MediaRole.publisher])

    const result = await authClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })

    expect(result).toHaveProperty('data', null)
    expect(getSignedUrl).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated requests', async () => {
    const result = await publicClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })

    expect(result).toHaveProperty('data', null)
    expect(getSignedUrl).not.toHaveBeenCalled()
  })

  it('errors when CLOUDFLARE_R2_BACKUPS_BUCKET is missing and never falls back to the public bucket', async () => {
    setRoles([MediaRole.developer])
    delete process.env.CLOUDFLARE_R2_BACKUPS_BUCKET

    const result = (await authClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })) as { errors?: Array<{ message: string }> }

    expect(result.errors?.[0].message).toBe(
      'Missing CLOUDFLARE_R2_BACKUPS_BUCKET'
    )
    expect(mockS3Send).not.toHaveBeenCalled()
  })

  it('returns a clear error when no backup object exists yet', async () => {
    setRoles([MediaRole.developer])
    mockS3Send.mockRejectedValueOnce(
      Object.assign(new Error('NotFound'), {
        name: 'NotFound',
        $metadata: { httpStatusCode: 404 }
      })
    )

    const result = (await authClient({
      document: MEDIA_DATABASE_BACKUP_QUERY
    })) as { errors?: Array<{ message: string }> }

    expect(result.errors?.[0].message).toBe('Media database backup not found')
  })

  it('returns presigned languages backup download details for a user with the developer role', async () => {
    setRoles([MediaRole.developer])

    const result = await authClient({
      document: LANGUAGES_DATABASE_BACKUP_QUERY
    })

    expect(HeadObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/languages-backup.sql.gz'
      })
    )
    expect(getSignedUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        Bucket: 'private-backups-bucket',
        Key: 'backups/languages-backup.sql.gz'
      }),
      { expiresIn: 900 }
    )
    expect(result).toHaveProperty(
      'data.languagesDatabaseBackup.url',
      'https://r2.example.com/backups/media-backup.sql.gz?sig=1'
    )
  })

  it('rejects languages backup requests without developer or superAdmin access', async () => {
    setRoles([MediaRole.publisher])

    const result = await authClient({
      document: LANGUAGES_DATABASE_BACKUP_QUERY
    })

    expect(result).toHaveProperty('data', null)
    expect(getSignedUrl).not.toHaveBeenCalled()
  })
})
