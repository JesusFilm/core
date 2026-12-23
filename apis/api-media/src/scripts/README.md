# Scripts

This directory contains standalone scripts that can be executed to perform various tasks.

## Data Import Script

The data import script allows you to import a database backup into the api-media database using psql.

### Usage

```bash
nx run api-media:data-import
```

### Environment Variables

The script requires the following environment variables:

- `PG_DATABASE_URL_MEDIA`: The connection string to the PostgreSQL database (required)
- Authentication for `api-media`'s `mediaDatabaseBackup` query (requires the `developer` `MediaRole` or `superAdmin`):
  - `DB_BACKUP_JWT` (or `MEDIA_BACKUP_JWT`): Firebase ID token sent as `Authorization: JWT <token>`, **or**
  - `FIREBASE_API_KEY`, `DB_BACKUP_EMAIL`, `DB_BACKUP_PASSWORD`: exchanged via Firebase sign-in for an ID token
  - `DB_BACKUP_GATEWAY_URL` (optional, falls back to `GATEWAY_URL`, then `https://api-gateway.central.jesusfilm.org/`). Must be `https`; `http` is only accepted for `localhost`, `127.0.0.1` or `[::1]`
- `DB_SEED_PATH` (optional override): Base URL for a custom/local backup mirror when not fetching via `mediaDatabaseBackup`

### Example

```bash
# Import via api-gateway using a developer Firebase JWT
DB_BACKUP_JWT="<firebase-id-token>" \
PG_DATABASE_URL_MEDIA="postgresql://postgres:postgres@localhost:5432/media" \
nx run api-media:data-import
```

### Process

The script will:

1. Check if the required environment variables are set
2. Look for or download a SQL backup file named `media-backup.sql.gz`
3. Decompress the file
4. Execute the SQL commands using `psql` with the following options:
   - Drops the existing public schema and recreates it
   - Uses single transaction mode for atomicity
   - Ensures errors stop the import process
5. Clean up temporary files

### Database Reset

The import process will completely reset your database by:

```sql
DROP SCHEMA public CASCADE; CREATE SCHEMA public;
```

This ensures a clean slate before importing the data and avoids conflicts with existing tables.

### Error Handling

The script includes error handling for various scenarios:

- Missing environment variables
- Failed download attempts
- File system operation failures
- Database connection issues

If any error occurs, the script will exit with a non-zero code and display an appropriate error message.

## Using Data Export Files

The data-export BullMQ job exports a sanitized dump of the api-media database in a format that can be directly imported with psql. The job runs automatically on a daily schedule and uploads `backups/media-backup.sql.gz` to the private backups R2 bucket (`CLOUDFLARE_R2_BACKUPS_BUCKET`).

### Importing a Data Export

Developers with the `developer` `MediaRole` (or `superAdmin`) can fetch a short-lived presigned download URL via `api-media`'s `mediaDatabaseBackup` GraphQL query, or run `nx run api-media:data-import` with `DB_BACKUP_JWT` set.

If you already have the compressed file locally:

```bash
gunzip -c media-backup.sql.gz | psql -U postgres -d media
```

### Export Format

The data export has the following characteristics:

1. Assembles `pre-data`, sanitized `data` (`--inserts`), and `post-data` into a single `media-backup.sql.gz` archive
2. Preserves full table schemas while excluding row data (`--exclude-table-data`) from prod-only asset/role/operational/user tables (`CloudflareImage`, `MuxVideo`, `CloudflareR2`, `UserMediaRole`, `MuxSubtitleTrack`, `VideoVariantUpload`, `VideoVariantReconciliation`, `Playlist`, `PlaylistItem`, `UserMediaProfile`, `_UserMediaProfileToVideo`, `ShortLink`, `ShortLinkCampaign`, `_ShortLinkToShortLinkCampaign`, `ShortLinkGlobalSlug`, `ShortLinkDestinationHistory`, `ShortLinkBlocklistDomain`)
3. Nulls out nullable `CloudflareR2` and `MuxVideo` foreign keys on `VideoVariant`, `VideoVariantDownload`, and `VideoSubtitle` before foreign-key constraints are restored, and splices back catalog `CloudflareImage` rows (`videoId IS NOT NULL`) with `uploadUrl`, `userId`, and `teamId` scrubbed
4. Removes schema ownership, privileges, publications, and subscriptions for portability

You can trigger a manual export using:

```bash
nx run api-media:data-export
```

## Update Arc.gt URLs Script

The update arc.gt URLs script updates VideoVariantDownload URLs from `https://arc.gt` to `https://api-v1.arclight.org` for specific distribution qualities.

### Usage

```bash
nx run api-media:update-arcgt-urls
```

### Process

The script will:

1. Find all VideoVariantDownloads with qualities: `distroLow`, `distroSd`, `distroHigh`
2. Filter for downloads with URLs starting with `https://arc.gt`
3. Update each URL by replacing `https://arc.gt` with `https://api-v1.arclight.org`
4. Process downloads in batches of 1000 for optimal performance
5. Preserve all URL paths and query parameters after the domain

### Target Qualities

The script only updates URLs for these specific qualities:

- `distroLow` - Distribution center low quality downloads
- `distroSd` - Distribution center SD quality downloads
- `distroHigh` - Distribution center high quality downloads

### URL Transformation

| Before                                          | After                                                        |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `https://arc.gt/video.mp4`                      | `https://api-v1.arclight.org/video.mp4`                      |
| `https://arc.gt/path/to/video.mp4?params=value` | `https://api-v1.arclight.org/path/to/video.mp4?params=value` |

### Error Handling

The script includes error handling for:

- Database connection issues
- Batch processing failures
- Progress tracking and reporting
- Individual update failures

If any error occurs, the script will exit with a non-zero code and display an appropriate error message.

## Recover Parent Variants Script

Operator command wrapping the `videoPublishChildren` mutation's `parentVariantsOnly`
mode. Compares a parent Video against its direct published children and recovers
any missing empty parent language Variants through the existing, tested
parent-Variant creation behavior — it never republishes Videos or child Variants,
and never touches an existing parent Variant.

### Usage

```bash
# Dry run (default) against the initial production target, 6_Acts
nx run api-media:recover-parent-variants

# Apply the recovery
nx run api-media:recover-parent-variants -- --apply

# Target a different parent Video
PARENT_VARIANT_RECOVERY_ID=some_other_series nx run api-media:recover-parent-variants -- --apply
```

### Flags and Environment Variables

- `--apply`: CLI flag — pass it to write; otherwise dry-run only
- `PARENT_VARIANT_RECOVERY_ID`: parent Video ID to audit/recover (default: `6_Acts`)

## Download Size Backfill Script

Finds every Download whose `size` is null, zero, or negative, classifies its
authoritative provider (Mux, R2, or a legacy URL), resolves a verified positive
byte length, and conditionally repairs only the `size` column. Defaults to
dry-run, processes all eligible rows globally in resumable batches, and never
overwrites a row that was corrected concurrently.

### Usage

```bash
# Dry run (default) across the full backlog
nx run api-media:backfill-download-sizes

# Apply writes
nx run api-media:backfill-download-sizes -- --apply

# Resume a previous run from its saved cursor
DOWNLOAD_SIZE_BACKFILL_RESUME=true nx run api-media:backfill-download-sizes -- --apply
```

### Flags and Environment Variables

- `--apply`: CLI flag — pass it to write; otherwise dry-run only
- `DOWNLOAD_SIZE_BACKFILL_RESUME`: set to `true` to continue from the saved cursor
  instead of starting from the beginning
- `DOWNLOAD_SIZE_BACKFILL_BATCH_SIZE`: rows fetched per database batch (default: 500)
- `DOWNLOAD_SIZE_BACKFILL_DOWNLOAD_ID` / `DOWNLOAD_SIZE_BACKFILL_VARIANT_ID` /
  `DOWNLOAD_SIZE_BACKFILL_PROVIDER`: optional filters (`mux`, `r2`, or `legacy`)
  for focused validation runs — global processing is the default when unset

### Output

- A redacted, append-friendly JSONL audit report at
  `.cache/api-media/download-size-backfill-report.jsonl` — one record per
  candidate Download with its ID, Variant ID, provider, prior size, verified
  size, outcome, and normalized error code. No credentials, signed query
  strings, or full URLs are included.
- A resumable cursor at `.cache/api-media/download-size-backfill-cursor.json`.
- A final summary grouped by provider and outcome (total candidates,
  repairable, applied, already-corrected, skipped, failed) printed to stdout.

## Mux Videos Script

The mux videos script processes video variants to create and manage Mux video assets, update HLS URLs, and process downloads. This script performs the same functions as the mux-videos worker but can be run on-demand.

### Usage

```bash
nx run api-media:mux-videos
```

### Environment Variables

The script requires the following environment variables:

- `MUX_ACCESS_TOKEN_ID`: Your Mux access token ID (required)
- `MUX_SECRET_KEY`: Your Mux secret key (required)

### Process

The script will:

1. **Import Mux Videos**: Create Mux assets for video variants that don't have them yet
   - Processes variants with masterHeight > 720p or originId != '1'
   - Creates Mux assets with appropriate resolution tiers (1080p, 1440p, 2160p)
   - Links the created assets to video variants

2. **Update HLS URLs**: Update streaming URLs for variants with Mux videos
   - Finds variants with Mux videos but non-Mux HLS URLs
   - Updates HLS URLs to use Mux streaming endpoints
   - Updates playback IDs in the database

3. **Process Downloads**: Create or update downloads for variants with Mux videos
   - Processes variants that either have no downloads or have non-Mux downloads
   - Excludes distro downloads (distroLow, distroSd, distroHigh) from replacement
   - Creates new Mux-based downloads when static renditions are ready

### Rate Limiting

The script includes rate limiting with 1.5-second delays between API requests to avoid hitting Mux API limits.

### Error Handling

The script includes comprehensive error handling for:

- Missing environment variables
- Mux API failures
- Database operation failures
- Network connectivity issues

If any error occurs, the script will log the error and continue processing other items when possible.
