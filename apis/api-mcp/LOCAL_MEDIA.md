# Local Media authoring setup

Issue #10795 under #10153 and #10157. Use this route for a local authoring stack
with the existing Media implementation. `pnpm dev:api` retains its normal Admin
startup. `pnpm dev:mcp` selects `Procfile.mcp` and starts only Auth and MCP, so it
requires the other services to be running separately. Foreman's Procfile option
is `--procfile`, not its `start --forward` option.

`pnpm mcp:local start <profile-directory>` selects `Procfile.mcp-local`, including
Auth, MCP, Gateway, Journeys, Media, Users and Languages. Every process runs its
existing Nx serve target with its own supplied environment. Repository dotenv
loading is disabled. Analytics and frontend processes are separate. No machine
hostname, private launcher, cloud storage or new provider implementation is needed.

## Prepare local state

Use the repository Node/pnpm toolchain and install dependencies:

```sh
pnpm install --frozen-lockfile
pnpm exec nx run-many -t prisma-generate --projects=prisma-auth,prisma-journeys,prisma-media,prisma-users,prisma-languages
```

Use the existing local PostgreSQL sidecar at loopback port 5432. Create new
logical databases named `auth_issue_10795`, `journeys_issue_10795`,
`media_issue_10795`, `users_issue_10795` and `languages_issue_10795`. For example,
on a host with PostgreSQL tools, using the standard local development credentials:

```sh
for domain in auth journeys media users languages; do
  PGPASSWORD=postgres createdb -h 127.0.0.1 -p 5432 -U postgres "${domain}_issue_10795"
done
```

An existing database is an instruction to inspect/reuse that fixture or choose a
new common suffix such as `_issue_10795_2`. Never reset or drop shared data.
The validator requires loopback database URLs, issue-specific names, a common
suffix and agreement about each logical database across participants.

Apply the existing migrations with each domain's issue-specific URL. Repeat this
command for `journeys`, `media`, `users` and `languages`, replacing both the URL
variable/domain and the config path:

```sh
PG_DATABASE_URL_MEDIA=postgresql://postgres:postgres@127.0.0.1:5432/media_issue_10795 \
  pnpm exec prisma migrate deploy --config libs/prisma/media/prisma.config.ts
```

Auth needs the separate migration/runtime roles, migration command and grants in
[Auth local startup](../api-auth/README.md#local-startup), using `auth_issue_10795`.
Keep `PG_DATABASE_URL_AUTH_MIGRATION` out of runtime profiles. Runtime readiness
also checks the restricted role and persisted issuer/environment binding. If
historical migrations fail, preserve the error as pending setup evidence. Do not
reset the database or mark migrations applied without executing their schema.

Media and Journeys start their existing workers. Give both processes a dedicated,
empty local Redis instance, for example on a container-capable host:

```sh
docker run --rm --name mcp-redis-10795 -p 127.0.0.1:16379:6379 \
  redis:latest redis-server --appendonly no
```

Use `REDIS_URL=127.0.0.1` and `REDIS_PORT=16379` in both profiles. This does not
join or stop the shared Compose project. Stop only this fixture with Ctrl-C or
`docker stop mcp-redis-10795`. Do not use Compose `down`, `--remove-orphans`, or
shared preview stop/start commands.

## Supply separate runtime profiles

Create a private directory outside the checkout, with mode 700 and these files
with mode 600: `api-auth.env`, `api-mcp.env`, `api-gateway.env`,
`api-journeys.env`, `api-media.env`, `api-users.env`, `api-languages.env`.
Use ordinary dotenv syntax, including quoted single-line JSON. Populate normal
API settings through the approved development secret workflow. Do not copy a
stage/production environment wholesale. Do not set `SKIP_ENV_VALIDATION` or
`NODE_ENV=test`; those would hide startup requirements or change authorization.

Start with the [granted-read configuration](GRANTED_READS.md#service-configuration),
[authoring flags](README.md#authoring-flags),
[permission participants](../api-auth/PERMISSIONS.md#required-configuration) and
[Media configuration](../api-media/README.mcp-media.md#local-services).
The following bindings are required in addition to each API's normal settings:

| Participant | Local settings                                                                                                                                                                                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth        | `AUTH_ENVIRONMENT=local`; loopback issuer/Admin/resource/gateway URLs; separate local database/runtime role; private `AUTH_JWKS`; cookie keys; distinct introspection, exchange, read-owner, read-media and each permission credential                                                                                                       |
| MCP         | `MCP_AUTH_MODE=granted-reads`, public URL, issuer URL, gateway URL and exchange secret matching Auth. Authoring settings use the existing signed decision contract. No database, issuer private key, provider or owning Media credential belongs here.                                                                                       |
| Gateway     | `MCP_READS_ENABLED=true`; owner `/mcp/reads` URL on Journeys port 4004; shared public issuer/audience/environment/JWK; internal secret matching Journeys                                                                                                                                                                                     |
| Journeys    | `MCP_READS_ENABLED=true`, `MCP_EDITS_ENABLED=true`; authority URL and read/permission credentials matching Auth; public trust settings; Admin origin; media owner URL and internal secret; normal Journeys/Users/Media databases; dedicated Redis                                                                                            |
| Media       | `MCP_MEDIA_ENABLED=true`; the same public trust settings; authority URL; read-media/permission-media secrets matching Auth; internal secret matching Journeys; normal Media/Journeys/Languages/Users databases; dedicated Redis; normal development Firebase, LaunchDarkly and Cloudflare image-account configuration; `UNSPLASH_ACCESS_KEY` |
| Users       | Users database; `MCP_READS_ENABLED=true`; `MCP_ACCOUNT_AUTHORITY_URL` and `MCP_ACCOUNT_AUTHORITY_SECRET` matching Auth's users permission credential                                                                                                                                                                                         |
| Languages   | Languages database and normal service configuration                                                                                                                                                                                                                                                                                          |

Set the same nonempty `GATEWAY_HMAC_SECRET` in Gateway, Journeys, Media, Users
and Languages, without surrounding whitespace. This signs and verifies ordinary
Admin GraphQL requests, separately from the MCP credentials. It is required
even when MCP media is disabled because the launcher still starts those subgraphs.
A missing or mismatched value produces a redacted `participants` / `credentials`
failure before any dependency probe runs.

Use consistent exact URLs and public JWKs. Example service origins are
`http://127.0.0.1:4011` for Auth, `http://127.0.0.1:4010/mcp` for MCP and
`http://127.0.0.1:4000` for Gateway. The Media owner URL is
`http://127.0.0.1:4005/mcp/media-sources`; the internal read audience is
`http://127.0.0.1:4000/mcp/reads`. Media and Journeys each need
`MCP_MEDIA_ENABLED=true`. Configure Admin separately with the same issuer and
gateway. The user performs sign-in/consent.

For source-only work, leave the image/video upload and generation flags off.
For direct uploads, enable MCP_IMAGE_UPLOADS_ENABLED and supply JOURNEYS_ADMIN_URL,
the existing Images configuration, and MCP_MEDIA_INGRESS_URL for the signed-in
Admin metadata continuation. There is no file ingress, upload ticket secret or
staging bucket. Video additionally needs its existing UGC Mux configuration;
generation additionally needs the Workers AI configuration. Both still depend
on the image-job runtime. The preflight reports direct-upload-config.
[The upload contract](../api-media/README.mcp-image-upload.md) records cutover,
provider defaults, same-job recovery and the limits of cancellation.

For intentional content-only authoring, set `MCP_MEDIA_ENABLED=false` in both
Journeys and Media and leave all job flags false. Keep normal Admin Media
configuration, databases and workers if running the full launcher. Source tools
and source-dependent edit alternatives disappear from refreshed discovery.

## Validate, start and inspect

```sh
pnpm mcp:local validate /path/to/private/profiles
pnpm mcp:local start /path/to/private/profiles
```

In another terminal:

```sh
pnpm mcp:local preflight /path/to/private/profiles
curl --fail http://127.0.0.1:4010/ready
curl --fail http://127.0.0.1:4011/ready
curl --fail http://127.0.0.1:4005/.well-known/apollo/server-health
```

`validate` reads configuration only. `start` also checks database schema presence
and Redis reachability before launching participants. `preflight` repeats those
checks, probes running participant ports and checks the signed Media configuration
endpoint against Journeys' trust binding. Each database connection/query and Redis
probe has a one-second bound; the Media configuration probe has a 250 ms bound.
No probe uploads, generates, bills a provider, grants access or changes content.
Database probes read catalog metadata. They do not prove transaction isolation.

Diagnostics contain fixed component/category/state fields and return a nonzero
exit for failure. They omit paths, endpoint values, credentials and raw errors.
Examples include `issuer-binding`, `credentials`, `local-databases`,
`unsplash-provider-config`, `isolated-redis`, `dependencies` and
`participant-reachability`. A disabled media profile reports `disabled`.
Provider credentials present in configuration produce `configured`, never a
provider success claim. `live-verification` remains `pending`.

MCP `/ready` retains its transport contract. `dataTools: true` means the data-tool
mode is configured. It does not mean Media, OAuth or any provider works.
Authorized `journeys_list` and `journey_read` carry `mediaAvailability`.
`configured` means the signed participant replied with compatible configuration;
`unavailable` means it did not, and `disabled` means the owner is disabled.
Source selection, Unsplash configuration, image/video uploads and generation are
separate fields. Refresh `tools/list` or the read after configuration changes or
recovery. Old owners without this metadata conservatively withhold media tools.
Final output checks carry the original informational capability snapshot with its
complete data hash. They still recheck content, rights, grants and revision. A
Media transition during output does not invalidate an otherwise unchanged content
read; the next fresh read probes the participant again.
These diagnostics confer no authority. Crafted requests still pass through owning
ACL/grant, flags, readiness, revision, replay and final output checks.

Stop the foreground launcher with Ctrl-C. Stop only the dedicated Redis fixture.
Retain the issue databases for readback/recovery evidence. The launcher makes no
shared preview or service-manager changes.

## Manual branch observations and supervisor handoff

Record the tested commit, configuration categories, commands and expected/actual
results without tokens, prompts, content or secret values. Controlled providers
establish application wiring only. Do not call a live generation provider in an
unattended run.

1. On the isolated fixture, before enabling Media, execute the exact ordinary
   Admin operations `ListUnsplashCollectionPhotos`, `GetMyCloudflareImages`,
   `CreateCloudflareUploadByFile` and `CreateAiImage`, field
   `createImageBySegmindPrompt`. Record the Gateway's refused `api-media` boundary.
   With the MCP owner disabled, compare source search/upload/attachment/cover
   failures with a successful journey read and content-only save. Read back revision
   and content to show denied effects made no change.
2. Start the configured existing Media participant. Repeat the four ordinary
   handlers with approved controlled providers. Through authenticated MCP, select
   library/history and Unsplash sources, explicitly request generation when that
   revision supports its local dependencies, and observe background/status paths.
   Record direct upload, fallback and generation observations under #10768, including every unexecuted check.
3. Attach ready sources to an Image and Card cover. Check replacement, clear,
   sparse crop/focal/alt changes, exact undo/redo and persisted readback. Exercise
   foreign/unready sources, View only, changed rights, expiry and revoked grants.
   Check preserved quota, operation identity, source provenance and successful
   library assets. Keep unknown allocation outcomes unresolved; do not allocate
   again under a new key. Use current Admin/provider behavior for upload validation,
   cancellation and retry. A frontend size check is not a backend guarantee.
4. After a successful control, stop only the fixture's Media process. Refresh
   discovery/read, exercise bounded failures, and verify content-only controls
   still work. Restore that process and make a fresh authorized attempt. Read back
   content/revision/history to exclude discarded content or duplicate mutations.
5. Run unit checks and required lint/fix/type checks. User browser rendering,
   Firebase sign-in/consent, live-provider results, video playback/trim, stage,
   image/ingress and Claude/ChatGPT checks need their own recorded observations.
   Release owner #10565 retains later release checks; AWS remains #10583.

For an existing preview, the supervisor should map these process-specific settings
through its normal secret and service-manager workflow, add the existing Media
process and isolated dependencies, validate both participant bindings, then run
the observations above after separately authorizing the environment change.
Do not treat this document or a listening port as completed preview acceptance.

## Evidence from this coding pass

The verified starting revision was `251ac514a5aac6092d0bc85a4ad824de07193552`,
including prerequisite #10799 through PR #10801. The unit command is:

```sh
pnpm exec nx run-many -t test-unit --projects=api-media,api-journeys,api-mcp
```

The PR records final test counts and checked commit. Isolated configuration,
signature/binding, mocked refusal/malformed-response, discovery and redaction
units run without service listeners or provider effects. Actual Gateway/Media
boundary reproduction, connected Admin/MCP handlers, SQL/worker behavior,
attachment/history persistence, service loss/recovery and browser acceptance have
not been executed in this coding container. Approved local profiles, Firebase
identities and a dedicated Redis fixture were not supplied. These checks remain
pending under the initial feature-buildout exception, not passed or waived.
