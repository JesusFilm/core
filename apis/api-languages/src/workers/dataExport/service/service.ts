import { spawn } from 'child_process'
import { createReadStream, createWriteStream, promises as fs } from 'fs'
import { join } from 'path'
import { pipeline } from 'stream/promises'
import { createGzip } from 'zlib'

import {
  CopyObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { Logger } from 'pino'

import { logger as baseLogger } from '../../../logger'

const BACKUP_FILE_NAME = 'languages-backup.sql'
const GZIPPED_BACKUP_FILE_NAME = `${BACKUP_FILE_NAME}.gz`

export const EXCLUDED_DATA_TABLES = ['UserLanguageRole'] as const

export function quoteTablePattern(table: string): string {
  return `public."${table}"`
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

function getBackupsBucket(): string {
  return requireNonEmptyEnv(
    'CLOUDFLARE_R2_BACKUPS_BUCKET',
    process.env.CLOUDFLARE_R2_BACKUPS_BUCKET
  )
}

function getS3Client(): S3Client {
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

/**
 * Checks if a file exists in R2 and creates a backup if it does
 */
async function backupExistingFile(
  client: S3Client,
  bucket: string,
  logger: Logger
): Promise<void> {
  const key = `backups/${GZIPPED_BACKUP_FILE_NAME}`

  try {
    await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key
      })
    )

    logger.info('Creating backup of existing file')
    await client.send(
      new CopyObjectCommand({
        Bucket: bucket,
        CopySource: `${bucket}/${key}`,
        Key: `${key}.bak`
      })
    )
    logger.info('Backup created successfully')
  } catch {
    logger.info('No existing backup file found')
  }
}

/**
 * Compresses a file using gzip
 */
async function compressFile(
  inputFile: string,
  outputFile: string,
  logger: Logger
): Promise<void> {
  logger.info('Compressing file with gzip')

  try {
    const source = createReadStream(inputFile)
    const destination = createWriteStream(outputFile)
    const gzip = createGzip()

    await pipeline(source, gzip, destination)

    logger.info('File compression completed')
  } catch (error) {
    logger.error({ error }, 'Error compressing file')
    throw error
  }
}

/**
 * Uploads a file to the private backups R2 bucket
 */
async function uploadToR2(filePath: string, logger: Logger): Promise<void> {
  const bucket = getBackupsBucket()
  const fileContent = await fs.readFile(filePath)
  const client = getS3Client()

  logger.info('Checking for existing backup file')
  await backupExistingFile(client, bucket, logger)

  logger.info('Uploading to R2')
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `backups/${GZIPPED_BACKUP_FILE_NAME}`,
      Body: fileContent,
      ContentType: 'application/gzip'
    })
  )

  logger.info('Upload to R2 completed')
}

/**
 * Executes pg_dump command to create a sanitized database backup as SQL
 */
async function executePgDump(
  outputFile: string,
  logger: Logger
): Promise<void> {
  const rawUrl = process.env.PG_DATABASE_URL_LANGUAGES?.trim()
  if (rawUrl == null || rawUrl === '') {
    throw new Error('Missing PG_DATABASE_URL_LANGUAGES')
  }

  return new Promise((resolve, reject) => {
    const databaseUrl = new URL(rawUrl)
    const host = databaseUrl.hostname
    const port = databaseUrl.port || '5432'
    const database = databaseUrl.pathname.slice(1)
    const username = decodeURIComponent(databaseUrl.username)

    const env = {
      ...process.env,
      PGPASSWORD: decodeURIComponent(databaseUrl.password)
    }

    const excludeTableDataArgs = EXCLUDED_DATA_TABLES.flatMap((table) => [
      '--exclude-table-data',
      quoteTablePattern(table)
    ])

    const args = [
      '-h',
      host,
      '-p',
      port,
      '-U',
      username,
      '-d',
      database,
      '--no-owner',
      '--no-privileges',
      '--no-publications',
      '--no-subscriptions',
      ...excludeTableDataArgs,
      '-f',
      outputFile
    ]

    logger.info('Starting database export')

    const dump = spawn('pg_dump', args, { env })

    dump.stderr.on('data', (data) => {
      logger.info(`pg_dump: ${data}`)
    })

    dump.on('close', (code) => {
      if (code === 0) {
        resolve()
      } else {
        const error = new Error(`pg_dump process exited with code ${code}`)
        logger.error({ error }, 'Failed to export database')
        reject(error)
      }
    })

    dump.on('error', (error) => {
      logger.error({ error }, 'Error spawning pg_dump process')
      reject(error)
    })
  })
}

async function removeIfExists(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath)
  } catch {
    // Ignore missing files during cleanup
  }
}

/**
 * Exports database to a sanitized SQL file, compresses it with gzip, and uploads it to the private backups R2 bucket
 */
export const service = async (customLogger?: Logger): Promise<void> => {
  const logger = customLogger ?? baseLogger.child({ worker: 'dataExport' })
  const outputDir = join(process.cwd(), 'exports')
  const outputFile = join(outputDir, BACKUP_FILE_NAME)
  const gzippedOutputFile = join(outputDir, GZIPPED_BACKUP_FILE_NAME)

  try {
    getBackupsBucket()
    await fs.mkdir(outputDir, { recursive: true })

    await executePgDump(outputFile, logger)
    await compressFile(outputFile, gzippedOutputFile, logger)
    await uploadToR2(gzippedOutputFile, logger)

    logger.info(
      'Database export, compression, and upload completed successfully'
    )
  } catch (error) {
    logger.error({ error }, 'Error during database export')
    throw error
  } finally {
    await Promise.all([
      removeIfExists(outputFile),
      removeIfExists(gzippedOutputFile)
    ])
  }
}
