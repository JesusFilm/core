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
- `DB_SEED_PATH`: The path or URL to the SQL backup file's location (required)
  - Local file: Provide the directory path where the backup is located
  - Remote URL: Provide a base URL where the backup can be downloaded from

### Example

```bash
# Import from a remote URL
DB_SEED_PATH="https://example.com/backups" \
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

The data-export BullMQ job exports the api-media database in a format that can be directly imported with psql. The job runs automatically on a daily schedule and uploads the exports to Cloudflare R2 storage.

### Importing a Data Export

To import a data export file, use one of the following methods:

```bash
# If you have the compressed file locally
gunzip -c media-backup.sql.gz | psql -U postgres -d media

# Or if you downloaded from R2
gunzip -c media-backup.sql.gz | psql -U postgres -d media
```

### Export Format

The data export has the following characteristics:

1. Uses PLAIN SQL format with INSERT statements rather than COPY commands
2. Excludes non-essential tables like CloudflareImage, MuxVideo, CloudflareR2, and UserMediaRole
3. Removes schema ownership and privileges for compatibility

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

## Media Validation Import Script

One-off import of the "Global Media Validation and Data Entry" sheet into the
Media Validation fields on Video (the Nexus "Media Validation" tab). Takes a
CSV export of the sheet as its only argument. The sheet holds real data and
this repo is public: keep the CSV, and the diff file it produces, out of git.

### Usage

```bash
# Dry run (default): summary + per-video diff, no writes
nx run api-media:import-media-validation -- /path/to/global-media-validation.csv

# Apply writes
nx run api-media:import-media-validation -- /path/to/global-media-validation.csv --apply
```

Relative CSV paths resolve from the workspace root.

### Column mapping

| Sheet column                                            | Video field                                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Gospel Presentation (Y/N)                               | `gospelPresentation`                                                              |
| Timestamp at START of Gospel Presentation               | `gospelStartSeconds`                                                              |
| Timestamp at END of Gospel Presentation                 | `gospelEndSeconds`                                                                |
| Cru Gospel Presentation INCLUDES Opportunity to Respond | `opportunityToRespond`                                                            |
| Timestamp of END of Opportunity to Respond              | `opportunityToRespondEndSeconds`                                                  |
| Biblically Accurate Portrayal of Jesus (Y/N)            | `biblicallyAccuratePortrayal`                                                     |
| Person of Jesus Displayed (Y/N)                         | `personOfJesusDisplayed`                                                          |
| Comments                                                | `validationComments`                                                              |
| Cru Gospel (previously identified) (Y/N)                | appended to `validationComments` as `Cru Gospel (previously identified): Yes\|No` |
| MCID                                                    | `Video.id`                                                                        |

Other columns are ignored. Timestamps accept `H:MM:SS` or `MM:SS`, exactly as
the Nexus form does. Blank cells leave the field as it is.

### Rules

- **Fill-only.** A field is written only while it is `NULL` in the DB. A DB
  value that differs from the sheet is reported as a conflict and never
  overwritten. Each update also re-checks `NULL` at write time, so a value
  entered in Nexus mid-run is reported under `changedSinceRead` rather than
  clobbered.
- Rows without an MCID or without any validation data are skipped. Duplicate
  MCIDs collapse to one video when their rows agree; if they disagree the
  video is skipped and listed under `duplicateConflicts`.
- MCIDs that are not Videos are listed under `unknownVideoIds` and skipped.
- Malformed Y/N or timestamp cells are reported and that field is skipped.
  Gospel timestamps that would put start after end are withheld.
- Writes go in transactions of 50 videos. Reruns are idempotent: once applied,
  every field matches and nothing is planned.

### Output

- A summary on stdout (videos to update per field with Y/N splits, skipped
  rows, conflicts, unknown ids, malformed values).
- A per-video diff at `.cache/api-media/media-validation-import-diff.json`
  (gitignored) listing every fill, conflict, unknown id and malformed value.
  With `--apply` it is written before any update, then rewritten with
  `applyResult` afterwards. If a batch fails, the rewrite keeps the batches
  already committed under `applyResult`, plus the `applyError`.

### Search and caches

Nothing needs re-syncing after the import. None of these fields is in the
Algolia video or variant records, so the script does not touch Algolia (and
so cannot disturb a shared dev index from a local run). They are
publisher-only GraphQL fields, and the API's response cache is skipped for
authenticated requests, so Nexus reads them fresh; the watch site never shows
them.

### Running against production

Run the dry run first and review the diff before applying. With WARP
connected, inject the production env without writing it to `.env`:

```bash
DOPPLER_TOKEN=$DOPPLER_API_MEDIA_TOKEN doppler run --project api-media --config prd -- \
  pnpm nx run api-media:import-media-validation -- /path/to/global-media-validation.csv

# After reviewing the summary, conflicts and .cache/api-media/media-validation-import-diff.json
DOPPLER_TOKEN=$DOPPLER_API_MEDIA_TOKEN doppler run --project api-media --config prd -- \
  pnpm nx run api-media:import-media-validation -- /path/to/global-media-validation.csv --apply
```

The first log line prints the target `database` (host and name, no
credentials): check it says the production host before applying.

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
