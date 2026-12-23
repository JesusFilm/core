import {
  type DatabaseBackupDownload,
  getLanguagesDatabaseBackupDownload,
  getMediaDatabaseBackupDownload
} from '../../lib/backup/r2'
import { builder } from '../builder'

const DatabaseBackup = builder
  .objectRef<DatabaseBackupDownload>('DatabaseBackup')
  .implement({
    description:
      'Presigned download details for a sanitized developer database backup',
    fields: (t) => ({
      url: t.string({
        nullable: false,
        description:
          'Short-lived presigned URL for downloading the gzipped SQL backup',
        resolve: (parent) => parent.url
      }),
      expiresAt: t.field({
        type: 'DateTime',
        nullable: false,
        description: 'Timestamp when the presigned download URL expires',
        resolve: (parent) => parent.expiresAt
      }),
      size: t.field({
        type: 'BigInt',
        nullable: false,
        description: 'Compressed backup size in bytes',
        resolve: (parent) => parent.size
      }),
      lastModified: t.field({
        type: 'DateTime',
        nullable: false,
        description: 'Timestamp when the backup object was last uploaded',
        resolve: (parent) => parent.lastModified
      })
    })
  })

const developerBackupAuth = {
  $any: { isDeveloper: true, isSuperAdmin: true }
} as const

builder.queryFields((t) => ({
  mediaDatabaseBackup: t.withAuth(developerBackupAuth).field({
    type: DatabaseBackup,
    nullable: false,
    description:
      'Returns a short-lived presigned download URL for the latest sanitized media database backup (requires the developer media role or superAdmin).',
    resolve: async () => await getMediaDatabaseBackupDownload()
  }),
  languagesDatabaseBackup: t.withAuth(developerBackupAuth).field({
    type: DatabaseBackup,
    nullable: false,
    description:
      'Returns a short-lived presigned download URL for the latest sanitized languages database backup (requires the developer media role or superAdmin).',
    resolve: async () => await getLanguagesDatabaseBackupDownload()
  })
}))
