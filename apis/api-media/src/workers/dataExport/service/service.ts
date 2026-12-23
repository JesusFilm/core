import { spawn } from 'child_process'
import fs, { promises as fsPromises } from 'fs'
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

import {
  MEDIA_BACKUP_OBJECT_KEY,
  getBackupsBucket,
  getBackupsS3Client
} from '../../../lib/backup/r2'
import { logger as baseLogger } from '../../../logger'

/**
 * This data export service is configured to run automatically on a daily schedule.
 * It runs at midnight every day (as configured in config.ts with EVERY_DAY_AT_MIDNIGHT).
 * No manual invocation is needed for this service.
 */

const DUMP_ARCHIVE_FILE_NAME = 'media-backup.dump'
const PRE_DATA_FILE_NAME = 'media-backup-pre-data.sql'
const DATA_FILE_NAME = 'media-backup-data.sql'
const CLOUDFLARE_IMAGES_COPY_FILE_NAME = 'media-backup-cloudflare-images.copy'
const POST_DATA_FILE_NAME = 'media-backup-post-data.sql'
const GZIPPED_BACKUP_FILE_NAME = 'media-backup.sql.gz'

/**
 * Tables whose rows are excluded from the sanitized developer backup while
 * preserving table DDL via `--exclude-table-data`.
 *
 * Includes:
 * - Asset/role tables with prod-only external IDs or permissions
 *   (CloudflareImage system rows with videoId IS NOT NULL are spliced back in
 *   scrubbed of uploadUrl/userId/teamId)
 * - FK-dependent transient ingestion/subtitle tables
 * - Non-catalog user-owned and short-link operational tables
 */
export const EXCLUDED_DATA_TABLES = [
  'CloudflareImage',
  'MuxVideo',
  'CloudflareR2',
  'UserMediaRole',
  'MuxSubtitleTrack',
  'VideoVariantUpload',
  'VideoVariantReconciliation',
  'Playlist',
  'PlaylistItem',
  'UserMediaProfile',
  '_UserMediaProfileToVideo',
  'ShortLink',
  'ShortLinkCampaign',
  '_ShortLinkToShortLinkCampaign',
  'ShortLinkGlobalSlug',
  'ShortLinkDestinationHistory',
  'ShortLinkBlocklistDomain'
] as const

const CLOUDFLARE_IMAGE_COLUMNS = [
  '"id"',
  '"uploadUrl"',
  '"userId"',
  '"createdAt"',
  '"uploaded"',
  '"updatedAt"',
  '"aspectRatio"',
  '"videoId"',
  '"blurhash"',
  '"blurhashAttemptedAt"',
  '"isAi"',
  '"teamId"'
].join(', ')

export const SANITIZE_FOREIGN_KEYS_SQL = [
  'UPDATE public."VideoVariant" SET "assetId" = NULL, "muxVideoId" = NULL WHERE "assetId" IS NOT NULL OR "muxVideoId" IS NOT NULL;',
  'UPDATE public."VideoVariantDownload" SET "assetId" = NULL WHERE "assetId" IS NOT NULL;',
  'UPDATE public."VideoSubtitle" SET "srtAssetId" = NULL, "vttAssetId" = NULL WHERE "srtAssetId" IS NOT NULL OR "vttAssetId" IS NOT NULL;'
].join('\n')

const PRUNE_ORPHAN_CLOUDFLARE_IMAGES_SQL =
  'DELETE FROM public."CloudflareImage" WHERE "videoId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public."Video" WHERE public."Video"."id" = public."CloudflareImage"."videoId");'

export const CLOUDFLARE_IMAGE_COPY_QUERY = `\\copy (SELECT "id", NULL AS "uploadUrl", 'system' AS "userId", "createdAt", "uploaded", "updatedAt", "aspectRatio", "videoId", "blurhash", "blurhashAttemptedAt", "isAi", NULL AS "teamId" FROM public."CloudflareImage" WHERE "videoId" IS NOT NULL) TO STDOUT`

interface DatabaseConnection {
  host: string
  port: string
  database: string
  username: string
  env: NodeJS.ProcessEnv
}

function parseDatabaseConnection(): DatabaseConnection {
  const rawUrl = process.env.PG_DATABASE_URL_MEDIA?.trim()
  if (rawUrl == null || rawUrl === '') {
    throw new Error('Missing PG_DATABASE_URL_MEDIA')
  }

  const databaseUrl = new URL(rawUrl)
  return {
    host: databaseUrl.hostname,
    port: databaseUrl.port || '5432',
    database: databaseUrl.pathname.slice(1),
    username: decodeURIComponent(databaseUrl.username),
    env: {
      ...process.env,
      PGPASSWORD: decodeURIComponent(databaseUrl.password)
    }
  }
}

export function quoteTablePattern(table: string): string {
  return `public."${table}"`
}

async function backupExistingFile(
  client: S3Client,
  bucket: string,
  key: string,
  logger: Logger
): Promise<void> {
  try {
    await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key
      })
    )

    logger.info(`Creating backup of existing file at ${key}`)
    await client.send(
      new CopyObjectCommand({
        Bucket: bucket,
        CopySource: `${bucket}/${key}`,
        Key: `${key}.bak`
      })
    )
    logger.info('Backup created successfully')
  } catch {
    logger.info(`No existing file found at ${key}`)
  }
}

async function uploadToR2(filePath: string, logger: Logger): Promise<void> {
  const bucket = getBackupsBucket()
  const client = getBackupsS3Client()
  const key = MEDIA_BACKUP_OBJECT_KEY

  logger.info(`Checking for existing file at ${key}`)
  await backupExistingFile(client, bucket, key, logger)

  logger.info(`Uploading to private backups R2 bucket at key: ${key}`)
  const fileContent = await fsPromises.readFile(filePath)
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: fileContent,
      ContentType: 'application/gzip'
    })
  )

  logger.info('Upload to R2 completed')
}

async function runPostgresTool(
  command: 'pg_dump' | 'pg_restore',
  args: string[],
  env: NodeJS.ProcessEnv,
  outputFile: string,
  logger: Logger
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args, '-f', outputFile], { env })

    let stderrData = ''
    child.stderr.on('data', (data) => {
      stderrData += data.toString()
    })

    child.on('close', (code) => {
      if (code === 0) {
        fsPromises.stat(outputFile).then(
          (stats) => {
            if (stats.size === 0) {
              logger.error(`${command} output file is empty: ${outputFile}`)
              reject(new Error(`${command} output file is empty`))
              return
            }
            logger.info(
              `${command} completed: ${outputFile} (${stats.size} bytes)`
            )
            resolve()
          },
          (error) => {
            logger.error({ error }, `Failed to get ${command} output stats`)
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        )
        return
      }

      const error = new Error(`${command} process exited with code ${code}`)
      logger.error({ error, outputFile }, 'Failed to export database')
      if (stderrData) {
        logger.error(`${command} stderr: ${stderrData}`)
      }
      reject(error)
    })

    child.on('error', (error) => {
      logger.error({ error, outputFile }, `Error spawning ${command} process`)
      reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

/**
 * Dumps schema and sanitized rows in one `pg_dump`, so both come from the same
 * snapshot even if a migration lands during the export.
 */
async function dumpArchive(
  conn: DatabaseConnection,
  archiveFile: string,
  logger: Logger
): Promise<void> {
  await runPostgresTool(
    'pg_dump',
    [
      '-h',
      conn.host,
      '-p',
      conn.port,
      '-U',
      conn.username,
      '-d',
      conn.database,
      '-F',
      'c',
      '--inserts',
      '--no-publications',
      '--no-subscriptions',
      ...EXCLUDED_DATA_TABLES.flatMap((table) => [
        '--exclude-table-data',
        quoteTablePattern(table)
      ])
    ],
    conn.env,
    archiveFile,
    logger
  )
}

/** Writes one section of the archive as plain SQL, without a database. */
async function extractSection(
  archiveFile: string,
  section: 'pre-data' | 'data' | 'post-data',
  outputFile: string,
  logger: Logger
): Promise<void> {
  await runPostgresTool(
    'pg_restore',
    [
      `--section=${section}`,
      '--no-owner',
      '--no-privileges',
      '--no-publications',
      '--no-subscriptions',
      archiveFile
    ],
    process.env,
    outputFile,
    logger
  )
}

async function exportSystemCloudflareImages(
  conn: DatabaseConnection,
  outputFile: string,
  logger: Logger
): Promise<number> {
  logger.info('Starting scrubbed catalog CloudflareImage data export')

  return new Promise((resolve, reject) => {
    const args = [
      '-h',
      conn.host,
      '-p',
      conn.port,
      '-U',
      conn.username,
      '-d',
      conn.database,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      CLOUDFLARE_IMAGE_COPY_QUERY
    ]

    const psql = spawn('psql', args, { env: conn.env })
    const writeStream = fs.createWriteStream(outputFile)

    let stderrData = ''
    psql.stderr.on('data', (data) => {
      stderrData += data.toString()
    })

    psql.stdout.pipe(writeStream)

    let settled = false
    let psqlClosed = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      psql.stdout?.unpipe?.(writeStream)
      psql.stdout?.destroy?.()
      writeStream.destroy()

      if (psqlClosed || psql.pid == null || typeof psql.kill !== 'function') {
        reject(error)
        return
      }

      const forceKillTimer = setTimeout(() => {
        psql.kill('SIGKILL')
      }, 5000)
      forceKillTimer.unref()

      psql.once('close', () => {
        clearTimeout(forceKillTimer)
        reject(error)
      })
      psql.kill('SIGTERM')
    }

    writeStream.on('error', (error) => {
      logger.error({ error }, 'Error writing CloudflareImage export file')
      fail(error instanceof Error ? error : new Error(String(error)))
    })

    psql.on('error', (error) => {
      logger.error({ error }, 'Error spawning psql for CloudflareImage export')
      fail(error instanceof Error ? error : new Error(String(error)))
    })

    psql.on('close', (code) => {
      psqlClosed = true
      if (settled) return
      if (code !== 0) {
        const error = new Error(
          `psql CloudflareImage export exited with code ${code}`
        )
        logger.error({ error }, 'Failed to export CloudflareImage data')
        if (stderrData) {
          logger.error(`psql stderr: ${stderrData}`)
        }
        fail(error)
        return
      }

      const finish = (): void => {
        fsPromises.stat(outputFile).then(
          (stats) => {
            logger.info(
              `Catalog CloudflareImage export completed (${stats.size} bytes)`
            )
            settled = true
            resolve(stats.size)
          },
          (error) => {
            fail(error instanceof Error ? error : new Error(String(error)))
          }
        )
      }

      if (writeStream.writableFinished) {
        finish()
      } else {
        writeStream.once('finish', finish)
      }
    })
  })
}

async function* createAssembledSqlStream(
  preDataFile: string,
  dataFile: string,
  cloudflareImagesCopyFile: string,
  cloudflareImagesSize: number,
  postDataFile: string
): AsyncGenerator<Buffer | string> {
  for await (const chunk of fs.createReadStream(preDataFile)) {
    yield chunk as Buffer
  }

  yield '\n'

  for await (const chunk of fs.createReadStream(dataFile)) {
    yield chunk as Buffer
  }

  yield `\n${SANITIZE_FOREIGN_KEYS_SQL}\n`

  if (cloudflareImagesSize > 0) {
    yield `\nCOPY public."CloudflareImage" (${CLOUDFLARE_IMAGE_COLUMNS}) FROM stdin;\n`
    for await (const chunk of fs.createReadStream(cloudflareImagesCopyFile)) {
      yield chunk as Buffer
    }
    yield '\\.\n'
    yield `${PRUNE_ORPHAN_CLOUDFLARE_IMAGES_SQL}\n`
  }

  yield '\n'

  for await (const chunk of fs.createReadStream(postDataFile)) {
    yield chunk as Buffer
  }
}

async function assembleAndCompressBackup(
  preDataFile: string,
  dataFile: string,
  cloudflareImagesCopyFile: string,
  cloudflareImagesSize: number,
  postDataFile: string,
  outputFile: string,
  logger: Logger
): Promise<void> {
  logger.info(`Assembling and compressing backup to ${outputFile}`)

  try {
    const gzip = createGzip()
    const destination = fs.createWriteStream(outputFile)

    await pipeline(
      createAssembledSqlStream(
        preDataFile,
        dataFile,
        cloudflareImagesCopyFile,
        cloudflareImagesSize,
        postDataFile
      ),
      gzip,
      destination
    )

    const stats = await fsPromises.stat(outputFile)
    if (stats.size === 0) {
      throw new Error('Compressed file is empty')
    }

    logger.info(`Compression completed: ${outputFile} (${stats.size} bytes)`)
  } catch (error) {
    logger.error({ error }, 'Error assembling and compressing SQL backup')
    throw error instanceof Error ? error : new Error(String(error))
  }
}

async function removeIfExists(filePath: string): Promise<void> {
  try {
    await fsPromises.unlink(filePath)
  } catch {
    // Ignore missing files during cleanup
  }
}

/**
 * Export sanitized data from the media database to the private backups R2 bucket
 */
export const service = async (customLogger?: Logger): Promise<void> => {
  const logger = customLogger ?? baseLogger.child({ worker: 'dataExport' })
  const outputDir = join(process.cwd(), 'exports')
  const archiveFile = join(outputDir, DUMP_ARCHIVE_FILE_NAME)
  const preDataFile = join(outputDir, PRE_DATA_FILE_NAME)
  const dataFile = join(outputDir, DATA_FILE_NAME)
  const cloudflareImagesCopyFile = join(
    outputDir,
    CLOUDFLARE_IMAGES_COPY_FILE_NAME
  )
  const postDataFile = join(outputDir, POST_DATA_FILE_NAME)
  const gzippedFile = join(outputDir, GZIPPED_BACKUP_FILE_NAME)

  try {
    // Fail fast if backup bucket or DB config is missing before dumping
    getBackupsBucket()
    const conn = parseDatabaseConnection()

    await fsPromises.mkdir(outputDir, { recursive: true })

    logger.info(
      {
        excludedDataTables: EXCLUDED_DATA_TABLES,
        format: 'PLAIN SQL (pre-data, sanitized data, post-data) from one dump'
      },
      'Starting sanitized database export'
    )

    await dumpArchive(conn, archiveFile, logger)
    const cloudflareImagesSize = await exportSystemCloudflareImages(
      conn,
      cloudflareImagesCopyFile,
      logger
    )
    await extractSection(archiveFile, 'pre-data', preDataFile, logger)
    await extractSection(archiveFile, 'data', dataFile, logger)
    await extractSection(archiveFile, 'post-data', postDataFile, logger)

    await assembleAndCompressBackup(
      preDataFile,
      dataFile,
      cloudflareImagesCopyFile,
      cloudflareImagesSize,
      postDataFile,
      gzippedFile,
      logger
    )

    await uploadToR2(gzippedFile, logger)

    logger.info('Database export and upload completed successfully')
  } catch (error) {
    logger.error({ error }, 'Error during database export')
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    await Promise.all([
      removeIfExists(archiveFile),
      removeIfExists(preDataFile),
      removeIfExists(dataFile),
      removeIfExists(cloudflareImagesCopyFile),
      removeIfExists(postDataFile),
      removeIfExists(gzippedFile)
    ])
  }
}
