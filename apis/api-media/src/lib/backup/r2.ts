import {
  GetObjectCommand,
  HeadObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export const MEDIA_BACKUP_OBJECT_KEY = 'backups/media-backup.sql.gz'
export const LANGUAGES_BACKUP_OBJECT_KEY = 'backups/languages-backup.sql.gz'
export const BACKUP_PRESIGN_EXPIRES_IN_SECONDS = 15 * 60

export interface DatabaseBackupDownload {
  url: string
  expiresAt: Date
  size: bigint
  lastModified: Date
}

function requireNonEmptyEnv(
  label: string,
  ...values: Array<string | undefined>
): string {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed != null && trimmed !== '') {
      return trimmed
    }
  }
  throw new Error(`Missing ${label}`)
}

export function getBackupsBucket(): string {
  return requireNonEmptyEnv(
    'CLOUDFLARE_R2_BACKUPS_BUCKET',
    process.env.CLOUDFLARE_R2_BACKUPS_BUCKET
  )
}

export function getBackupsS3Client(): S3Client {
  const endpoint = requireNonEmptyEnv(
    'CLOUDFLARE_R2_BACKUPS_ENDPOINT or CLOUDFLARE_R2_ENDPOINT',
    process.env.CLOUDFLARE_R2_BACKUPS_ENDPOINT,
    process.env.CLOUDFLARE_R2_ENDPOINT
  )
  const accessKeyId = requireNonEmptyEnv(
    'CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID or CLOUDFLARE_R2_ACCESS_KEY_ID',
    process.env.CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID,
    process.env.CLOUDFLARE_R2_ACCESS_KEY_ID
  )
  const secretAccessKey = requireNonEmptyEnv(
    'CLOUDFLARE_R2_BACKUPS_SECRET or CLOUDFLARE_R2_SECRET',
    process.env.CLOUDFLARE_R2_BACKUPS_SECRET,
    process.env.CLOUDFLARE_R2_SECRET
  )

  return new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey
    }
  })
}

function isObjectNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error == null) return false
  const candidate = error as {
    name?: string
    $metadata?: { httpStatusCode?: number }
  }
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  )
}

export async function getDatabaseBackupDownload(
  key: string,
  notFoundMessage: string
): Promise<DatabaseBackupDownload> {
  const bucket = getBackupsBucket()
  const client = getBackupsS3Client()

  let head
  try {
    head = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key
      })
    )
  } catch (error) {
    if (isObjectNotFoundError(error)) {
      throw new Error(notFoundMessage, { cause: error })
    }
    throw error
  }

  const expiresAt = new Date(
    Date.now() + BACKUP_PRESIGN_EXPIRES_IN_SECONDS * 1000
  )
  const url = await getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key
    }),
    { expiresIn: BACKUP_PRESIGN_EXPIRES_IN_SECONDS }
  )

  return {
    url,
    expiresAt,
    size: BigInt(head.ContentLength ?? 0),
    lastModified: head.LastModified ?? new Date()
  }
}

export async function getMediaDatabaseBackupDownload(): Promise<DatabaseBackupDownload> {
  return await getDatabaseBackupDownload(
    MEDIA_BACKUP_OBJECT_KEY,
    'Media database backup not found'
  )
}

export async function getLanguagesDatabaseBackupDownload(): Promise<DatabaseBackupDownload> {
  return await getDatabaseBackupDownload(
    LANGUAGES_BACKUP_OBJECT_KEY,
    'Languages database backup not found'
  )
}
