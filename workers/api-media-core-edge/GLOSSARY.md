# api-media-core-edge (media edge worker)

The Cloudflare Worker on `api-media-core.jesusfilm.org/*` (`workers/api-media-core-edge`), the public domain of api-media's R2 bucket `prd-api-media-core`. Serves videos from the NZ Mirror with an R2 Fallback and everything else from R2. Owns no entities; the bucket's objects are written by api-media.

## Language

**NZ Mirror**:
The anonymous S3 endpoint `https://s3.jesusfilm.nz/prd-api-media-core/` (Versity S3 Gateway), a one-way copy of the bucket synced from R2 by Tatai. Serves video keys only. Copies new and changed objects but never deletions.
_Avoid_: CDN, origin (it is a copy, not the source of truth)

**Video Key**:
A key ending in `.mp4`, `.mov` or `.m4v`, case-insensitively. The only keys the Worker asks the NZ Mirror for; subtitles, audio previews, flags and backups always come from R2.
_Avoid_: media file (subtitles are media too)

**R2 Fallback**:
Serving a Video Key from R2 because the NZ Mirror threw or answered anything other than 200, 206, 304, 412 or 416. Logged as `outcome: 'fallback'` (with the status) or `outcome: 'error'`. The path every new upload takes until the next sync.
_Avoid_: failover, retry

**Media Source**:
The `x-media-source` response header, `nz` or `r2`, naming which store answered.

**Test Host**:
`api-media-core-nz.jesusfilm.org`, a custom domain on the same Worker for checking it without the public route.
