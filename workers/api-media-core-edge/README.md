# api-media-core-edge

The Cloudflare Worker in front of api-media's R2 bucket `prd-api-media-core`.
Since 2026-12-04 21:50 UTC every request to its public domain,
`api-media-core.jesusfilm.org/*`, goes through this Worker.

## What it does

| Request                                                          | Served from                                                                |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Video key: `.mp4`, `.mov`, `.m4v` (any case)                     | NZ S3 mirror `https://s3.jesusfilm.nz/prd-api-media-core/<key>`, else R2   |
| Anything else (`.srt`, `.vtt`, audiopreview, flags, ...)         | R2, through the `MEDIA` binding. Subtitles are deliberately never from NZ. |
| `OPTIONS`                                                        | `204` preflight (`GET, HEAD`, echoes the requested headers, max-age 1 day) |
| Any other method                                                 | `405`, `Allow: GET, HEAD, OPTIONS`                                         |
| Empty key, invalid percent-encoding, or any key under `backups/` | `404`                                                                      |

Every response carries `Access-Control-Allow-Origin: *` and
`Access-Control-Expose-Headers: Access-Control-Allow-Origin,ETag`, and every
served object carries `x-media-source: nz` or `x-media-source: r2`.

### NZ mirror (videos)

The mirror is a Versity S3 Gateway allowing anonymous `GetObject`, synced from
R2 by Tatai. The Worker forwards only `Range` and the conditional headers
(`If-Match`, `If-None-Match`, `If-Modified-Since`, `If-Unmodified-Since`,
`If-Range`) and passes back only the content headers (`Content-Type`,
`-Length`, `-Range`, `Accept-Ranges`, `ETag`, `Last-Modified`,
`Content-Disposition`, `-Encoding`, `-Language`).

- `Last-Modified` from the mirror is the date the sync copied the object. The
  original time travels in `x-amz-meta-mtime` (seconds), and the Worker uses
  that when present.
- `200`, `206`, `304`, `412` and `416` are passed through. Anything else, or a
  thrown fetch, falls back to R2 and logs
  `{ source: 'nz', outcome: 'fallback' | 'error', ... }` (Workers Observability).
  This R2 fallback is also how every new upload is served until the next sync.
- `Cache-Control: max-age=14400` replaces the mirror's `no-store`.

### R2 (everything else, and the video fallback)

Served with the object's stored HTTP metadata, `ETag`, `Last-Modified` (upload
time) and `Accept-Ranges: bytes`. A fallen-back video gets
`Cache-Control: max-age=14400` unless the object stores its own.

- **Range** (GET only): offset, offset+length and suffix ranges answer `206`
  with a correct `Content-Range`; an unsatisfiable range (R2 error `10039`)
  answers `416`. R2's own public domain ignores `Range` on objects over 1 GB and
  answers `200` with the whole file; the Worker answers those correctly. A HEAD
  ignores `Range` and answers from the object's metadata (`200`, or `304` /
  `412` from the conditions below), never `206` or `416`.
- **If-Range** (GET): R2 does not evaluate it, so with `If-Range` present the
  Worker ignores `Range` and serves the whole object. A resumed download
  therefore never splices bytes from a changed object. The other conditional
  headers still apply, so the answer is `200` with the whole object unless one
  of them gives `304` or `412`.
- **Conditional** (GET and HEAD), evaluated in RFC 9110 order: a failed
  `If-Match` (or, only without it, `If-Unmodified-Since`) answers `412`; then a
  matching `If-None-Match` (or, only without it, a satisfied
  `If-Modified-Since`) answers `304`. A date that is not an RFC 9110
  HTTP-date (an ISO 8601 date, say) is ignored. R2's `onlyIf` gets the same
  headers with the ignored date conditions dropped; when it reports a failure the Worker's
  own evaluation picks 412 or 304, since R2 does not say which condition
  failed.
- **Storage errors**: any other R2 failure answers `500` and logs
  `{ source: 'r2', outcome: 'error', key, error }`.
- R2 can return a `range` whose `suffix` key is present with value `undefined`;
  `byteRange` compares the value (`range.suffix !== undefined`), never the key,
  or it emits `bytes NaN-...`.

There is no caching layer (no Cache API); the mirror sends `no-store` anyway.

Hosts, routes and endpoints named in `GLOSSARY.md` terms: the **NZ Mirror** is
`https://s3.jesusfilm.nz/prd-api-media-core/`, **Video Keys** are keys
with the extensions above (any other video format, `.webm` say, goes straight
to R2), the **Media Source** is the `x-media-source` header, and the
**Test Host** is `api-media-core-nz.jesusfilm.org`.

## Environments

| Environment     | Worker name               | Routes                                                                                                          | `MEDIA` bucket       |
| --------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------- |
| dev (top level) | `api-media-core-edge-dev` | none; local only                                                                                                | simulated locally    |
| `prod`          | `api-media-core-edge`     | `api-media-core.jesusfilm.org/*` (zone route), `api-media-core-nz.jesusfilm.org` (custom domain, the test host) | `prd-api-media-core` |

There is no `stage` environment: no staging api-media bucket has its own
public domain (stage's data points at `api-media-core.jesusfilm.org`), so a
stage Worker would front nothing. The project's default `deploy` target is a
no-op; `nx deploy api-media-core-edge --prod` runs `wrangler deploy --env=prod`.

## Deployment

`.github/workflows/worker-deploy.yml` runs `nx run-many --target=deploy` for
every affected worker: on `stage` the default (no-op) target, on `main` with
`--prod`, i.e. `wrangler deploy --env=prod` with `CLOUDFLARE_API_TOKEN` from
the repository secrets. **Any merge to `main` that touches this project
redeploys the live Worker.**

Don't deploy prod by hand; let `main` do it.

## Rollback

Delete the `api-media-core.jesusfilm.org/*` route in the Cloudflare dashboard
(zone `jesusfilm.org` → Workers Routes). It takes effect in about 5 seconds,
and the domain falls back to R2's own public bucket domain. `wrangler deploy`
never removes a route, so redeploying an older version is not a rollback of
the routing; the next deploy from `main` re-adds the route.

To undo only a bad code change while keeping the routing, roll the Worker back
to its previous version (dashboard: Workers → `api-media-core-edge` →
Deployments), then revert the change on `main`.

## Known gaps (accepted)

- The NZ sync copies new and changed objects but never deletions. 11
  `2_0-ConsideringChristmas/` videos deleted from R2 are still served from NZ.
- api-media still uploads to R2. A new video is served from R2 through the
  fallback (NZ answers 404) until the next sync copies it.
- The R2 copies of videos will be deleted later, after which a video missing
  from NZ answers 404. Subtitles may later move out of the bucket.

## Development

```bash
nx serve api-media-core-edge   # wrangler dev on :8789, local R2
nx test api-media-core-edge    # vitest in the Workers pool, local R2, NZ stubbed
nx lint api-media-core-edge
nx type-check api-media-core-edge
```
