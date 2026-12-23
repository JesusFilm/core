import { spawn } from 'child_process'
import fs, { promises as fsPromises } from 'fs'
import { join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { createGunzip } from 'zlib'

import { prisma } from '../../../../libs/prisma/languages/src/client'

const DEFAULT_GATEWAY_URL = 'https://api-gateway.central.jesusfilm.org/'
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]']
const GZIPPED_BACKUP_FILE_NAME = 'languages-backup.sql.gz'
const BACKUP_FILE_NAME = 'languages-backup.sql'
const PROCESSED_BACKUP_FILE_NAME = 'languages-backup-processed.sql'

const LANGUAGES_DATABASE_BACKUP_QUERY = `
  query LanguagesDatabaseBackup {
    languagesDatabaseBackup {
      url
      expiresAt
      size
      lastModified
    }
  }
`

interface LanguagesDatabaseBackupGraphQLResponse {
  data?: {
    languagesDatabaseBackup?: {
      url: string
      expiresAt: string
      size: number | string
      lastModified: string
    } | null
  }
  errors?: Array<{ message: string }>
}

function redactUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return rawUrl.split('?')[0]
  }
}

/**
 * Rejects URLs that would send the backup JWT, or fetch the SQL we restore,
 * without TLS. Plain HTTP is only allowed to a loopback host.
 */
function assertSecureUrl(rawUrl: string, label: string): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`${label} is not a valid URL`)
  }

  if (parsed.protocol === 'https:') return
  if (
    parsed.protocol === 'http:' &&
    LOOPBACK_HOSTNAMES.includes(parsed.hostname)
  ) {
    return
  }

  throw new Error(
    `${label} must use https (http is only allowed for localhost): ${redactUrlForLog(rawUrl)}`
  )
}

async function resolveFirebaseIdToken(): Promise<string | null> {
  const directToken = process.env.DB_BACKUP_JWT?.trim()
  if (directToken != null && directToken !== '') {
    return directToken
  }

  const apiKey = process.env.FIREBASE_API_KEY?.trim()
  const email = process.env.DB_BACKUP_EMAIL?.trim()
  const password = process.env.DB_BACKUP_PASSWORD
  if (
    apiKey == null ||
    apiKey === '' ||
    email == null ||
    email === '' ||
    password == null ||
    password === ''
  ) {
    return null
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }
  )

  if (!response.ok) {
    const errorText = await response
      .text()
      .catch(() => 'No error text available')
    throw new Error(
      `Firebase sign-in failed: ${response.status} ${response.statusText} - ${errorText}`
    )
  }

  const payload = (await response.json()) as { idToken?: string }
  if (payload.idToken == null || payload.idToken === '') {
    throw new Error('Firebase sign-in response did not include an idToken')
  }

  return payload.idToken
}

async function fetchPresignedBackupUrl(token: string): Promise<string> {
  const gatewayUrl =
    process.env.DB_BACKUP_GATEWAY_URL?.trim() ||
    process.env.GATEWAY_URL?.trim() ||
    DEFAULT_GATEWAY_URL

  assertSecureUrl(gatewayUrl, 'Backup gateway URL')

  console.log(
    `Requesting languages database backup URL from ${redactUrlForLog(gatewayUrl)}`
  )

  const response = await fetch(gatewayUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `JWT ${token}`
    },
    body: JSON.stringify({
      query: LANGUAGES_DATABASE_BACKUP_QUERY
    })
  })

  if (!response.ok) {
    const errorText = await response
      .text()
      .catch(() => 'No error text available')
    throw new Error(
      `Failed to request languages backup URL: ${response.status} ${response.statusText} - ${errorText}`
    )
  }

  const payload =
    (await response.json()) as LanguagesDatabaseBackupGraphQLResponse
  if (payload.errors != null && payload.errors.length > 0) {
    throw new Error(
      `GraphQL error requesting languages backup URL: ${payload.errors.map((e) => e.message).join('; ')}`
    )
  }

  const url = payload.data?.languagesDatabaseBackup?.url
  if (url == null || url === '') {
    throw new Error('languagesDatabaseBackup query returned no download URL')
  }
  assertSecureUrl(url, 'Backup download URL')

  return url
}

/**
 * Downloads a file from a URL and saves it locally
 */
async function downloadFile(url: string, outputPath: string): Promise<void> {
  console.log(`Downloading file from ${redactUrlForLog(url)}`)

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/gzip'
      }
    })

    if (!response.ok) {
      const errorText = await response
        .text()
        .catch(() => 'No error text available')
      console.error(
        `Download failed: ${response.status} ${response.statusText}`
      )
      throw new Error(
        `Failed to download file: ${response.status} ${response.statusText} - ${errorText}`
      )
    }

    if (!response.body) {
      throw new Error('Response body is null')
    }

    const fileStream = fs.createWriteStream(outputPath)
    await pipeline(Readable.fromWeb(response.body as any), fileStream)

    // Verify the file was downloaded and has content
    const stats = await fsPromises.stat(outputPath)
    if (stats.size === 0) {
      throw new Error('Downloaded file is empty')
    }

    console.log('Download completed')
  } catch (error) {
    console.error('Error downloading file:', error)
    throw error
  }
}

/**
 * Decompresses a gzipped file
 */
async function decompressFile(
  inputFile: string,
  outputFile: string
): Promise<void> {
  console.log('Decompressing file')

  try {
    // Verify the input file exists
    try {
      await fsPromises.access(inputFile)
    } catch (error) {
      throw new Error(
        `Input file does not exist or is not accessible: ${inputFile}`,
        { cause: error }
      )
    }

    const source = fs.createReadStream(inputFile)
    const gunzip = createGunzip()
    const destination = fs.createWriteStream(outputFile)

    await pipeline(source, gunzip, destination)

    // Verify the output file exists and has content
    const stats = await fsPromises.stat(outputFile)
    if (stats.size === 0) {
      throw new Error('Decompressed file is empty')
    }

    console.log('File decompression completed')
  } catch (error) {
    console.error('Error decompressing file:', error)
    throw error
  }
}

/**
 * Preprocesses the SQL file to ensure compatibility with existing database
 */
async function preprocessSqlFile(
  inputFile: string,
  outputFile: string
): Promise<void> {
  console.log('Preprocessing SQL file for compatibility')

  try {
    const sqlContent = await fsPromises.readFile(inputFile, 'utf8')

    // Remove all CREATE PUBLICATION statements completely
    const processedContent = sqlContent.replace(
      /CREATE PUBLICATION .* FOR .*;(\r?\n)?/g,
      ''
    )

    await fsPromises.writeFile(outputFile, processedContent)
    console.log('SQL file preprocessing completed')
  } catch (error) {
    console.error('Error preprocessing SQL file:', error)
    throw error
  }
}

/**
 * Executes psql command to restore a database from SQL file
 */
async function executePsql(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      // Verify the SQL file exists
      void fsPromises
        .access(filePath)
        .catch((error) => {
          reject(
            new Error(
              `SQL file does not exist or is not accessible: ${filePath}`
            )
          )
          return
        })
        .then(() => {
          const databaseUrl = new URL(
            process.env.PG_DATABASE_URL_LANGUAGES ?? ''
          )
          const host = databaseUrl.hostname
          const port = databaseUrl.port
          const database = databaseUrl.pathname.slice(1)
          const username = databaseUrl.username

          const env = {
            ...process.env,
            PGPASSWORD: decodeURIComponent(databaseUrl.password)
          }

          const args = [
            '-h',
            host,
            '-p',
            port,
            '-U',
            username,
            '-d',
            database,
            '-v',
            'ON_ERROR_STOP=1',
            '--single-transaction',
            '-c',
            'DROP SCHEMA public CASCADE; CREATE SCHEMA public;',
            '-f',
            filePath
          ]

          console.log(`Starting database restore with psql on ${database}`)

          const psql = spawn('psql', args, { env })

          // Collect stderr for error reporting
          let stderrData = ''
          psql.stderr.on('data', (data) => {
            const chunk = data.toString()
            stderrData += chunk
          })

          psql.on('close', (code) => {
            if (code === 0) {
              console.log('Database restore completed successfully')
              resolve()
            } else {
              const error = new Error(`psql process exited with code ${code}`)
              console.error('Failed to restore database:', error)
              if (stderrData) {
                console.error('psql stderr:', stderrData)
              }
              reject(error)
            }
          })

          psql.on('error', (error) => {
            console.error('Error spawning psql process:', error)
            reject(error)
          })
        })
    } catch (error) {
      const wrappedError =
        error instanceof Error ? error : new Error(String(error))
      console.error('Error in psql execution setup:', wrappedError)
      reject(wrappedError)
    }
  })
}

async function main(): Promise<void> {
  let gzippedFile: string | null = null
  let sqlFile: string | null = null
  let processedSqlFile: string | null = null

  try {
    console.log('Starting data import script')

    // Check required environment variables
    if (!process.env.PG_DATABASE_URL_LANGUAGES) {
      throw new Error(
        'PG_DATABASE_URL_LANGUAGES environment variable is not set'
      )
    }

    const seedPath = process.env.DB_SEED_PATH?.trim()
    let fullUrl: string

    if (seedPath != null && seedPath !== '') {
      const normalizedBaseUrl = seedPath.endsWith('/')
        ? seedPath
        : `${seedPath}/`
      fullUrl = `${normalizedBaseUrl}${GZIPPED_BACKUP_FILE_NAME}`
    } else {
      const token = await resolveFirebaseIdToken()
      if (token == null) {
        throw new Error(
          'Set DB_BACKUP_JWT (or FIREBASE_API_KEY + DB_BACKUP_EMAIL + DB_BACKUP_PASSWORD) to fetch from api-media, or set DB_SEED_PATH'
        )
      }
      fullUrl = await fetchPresignedBackupUrl(token)
    }

    console.log(`Using SQL backup from: ${redactUrlForLog(fullUrl)}`)

    try {
      const tempDir = join(process.cwd(), 'imports')
      await fsPromises.mkdir(tempDir, { recursive: true })

      // Download the gzipped SQL file
      gzippedFile = join(tempDir, GZIPPED_BACKUP_FILE_NAME)
      await downloadFile(fullUrl, gzippedFile)

      // Decompress the file
      sqlFile = join(tempDir, BACKUP_FILE_NAME)
      await decompressFile(gzippedFile, sqlFile)

      // Preprocess the SQL file
      processedSqlFile = join(tempDir, PROCESSED_BACKUP_FILE_NAME)
      await preprocessSqlFile(sqlFile, processedSqlFile)

      // Import the SQL file using psql
      await executePsql(processedSqlFile)

      // Update import times
      await prisma.importTimes.upsert({
        where: { modelName: 'dataImport' },
        update: { lastImport: new Date() },
        create: { modelName: 'dataImport', lastImport: new Date() }
      })

      console.log('Data import completed successfully')
    } finally {
      // Clean up temporary files
      try {
        if (gzippedFile) {
          await fsPromises
            .unlink(gzippedFile)
            .catch((err) =>
              console.warn(`Failed to delete temp file: ${gzippedFile}`)
            )
        }
        if (sqlFile) {
          await fsPromises
            .unlink(sqlFile)
            .catch((err) =>
              console.warn(`Failed to delete temp file: ${sqlFile}`)
            )
        }
        if (processedSqlFile) {
          await fsPromises
            .unlink(processedSqlFile)
            .catch((err) =>
              console.warn(`Failed to delete temp file: ${processedSqlFile}`)
            )
        }
      } catch (cleanupError) {
        console.warn('Error cleaning up temporary files')
      }
    }

    process.exit(0)
  } catch (error) {
    console.error('Error during database restore:', error)
    process.exit(1)
  }
}

if (require.main === module) {
  // This script is being run directly
  main().catch((error) => {
    console.error('Unhandled error:', error)
    process.exit(1)
  })
}

export default main
