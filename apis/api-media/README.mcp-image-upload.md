# MCP file uploads through ordinary Media GraphQL

Issue #10957, part of #10153. New MCP image and video file uploads use the
same GraphQL operations and Media records as Journeys Admin. Generation keeps
its existing job, quota, dispatch, observation and recovery behavior.

## Client flow

1. Call `journey_media_start` with `kind: image_upload` or `video_upload`, a
   file manifest and an idempotency key. A manifest is required by the server.
   Keep the exact key and payload after a lost response.
2. The existing restricted `/mcp/reads` route obtains a journey permit. Journeys
   calls Gateway's closed `/mcp/media` entry point with that bound request.
   Gateway constructs a fixed operation and executes ordinary federation:
   `createCloudflareUploadByFile` or `createMuxVideoUploadByFile`. Caller-supplied
   GraphQL, arbitrary fields, team IDs and provider options are unavailable.
3. Transfer bytes directly to the returned `upload.url`. Images uses POST
   multipart field `file`; Mux uses PUT with the normal client/provider retry
   behavior. Keep the capability URL out of chat, logs and evidence. Provider
   credentials remain in Media. No application endpoint accepts the file bytes.
4. If the direct image transfer returns HTTP 415, immediately call
   `journey_media_report_failure` with that allocation's `journeyId` and
   `jobId`, and `httpStatus: 415`. The allocation response includes this
   instruction. Stop polling the rejected attempt and retry with a valid image
   and a new allocation and idempotency key. Do not report timeouts, unavailable
   responses, other statuses or video uploads. Reports accept no provider text.
5. Poll `journey_media_status` with the returned `jobId` and `mediaKind` as
   `kind`. For files, `jobId` identifies the ordinary Media record. Image status
   verifies Cloudflare's uploaded state before invoking ordinary
   `cloudflareUploadComplete` behavior. Video status executes `getMyMuxVideo`.
   Failed or unfinished uploads expose no attachable source.
6. Attach the returned ready `asset` through a separate current-revision
   `journey_edit`. Allocation and completion never modify journey content.
   The existing permissions, source gate and revision checks govern that edit.

File manifest limits remain input validation, not server verification of bytes
sent directly to a provider. Images accepts the existing manifest formats up to
10,000,000 bytes; videos accept MP4/MOV up to 1,000,000,000 bytes. Actual provider
acceptance, URL expiry and transfer retry retain ordinary Admin behavior.
The uploading client controls transfer cancellation. `journey_media_cancel`
now applies only to generation jobs.

## Authorization and persistence

The restricted credential cannot reach general Admin GraphQL. Gateway removes
client authorization before federation and forwards the bound request only to
Media. Normal Firebase-authenticated Admin requests retain their existing path.
Media validates the actual federated operation, including arguments and selected
fields, before creating its restricted authenticated context. No Firebase token
is created or returned to the MCP client.

API Users' private `media-upload-check` validates the current person through its
existing identity check and rechecks the specific `UserAIAgent`, request-bound
permit, journey selection, expiry, version, gates and executor fences. Media
also checks accepted terms, current journey access, Allow AI editing and current
team ownership before allocation and protected output. Attachment independently
repeats the existing owning checks. Status cannot disclose another connection's
or journey's upload information, even if the person can browse that media.

The nullable `mcpUpload` JSON on `CloudflareImage` and `MuxVideo` records binds
connection, journey and payload. It is private persistence, absent from GraphQL.
The ordinary Admin team resolver still decides team versus personal ownership.
Cloudflare custom IDs use an `mcp-` prefix because its [direct-upload API](https://developers.cloudflare.com/api/images/methods/direct-upload/) excludes bare UUID custom IDs. Mux uses an ordinary UUID. Both forms are accepted by the retained `jobId` tool field.
The ordinary record and a shared `McpMediaAllocation` claim commit before provider
allocation. Image upload, video upload and image generation share the claim's
`connectionId` and `key` primary key. The claim binds the owner, authorized
journey, kind and schema-canonical payload hash. A changed authorized request
returns `IDEMPOTENCY_KEY_REUSED`; denied requests still fail authorization first.
Independent connections can reuse a key. JSON property order does not affect replay.

Image and video file uploads share two active slots per person across all
connections. Provider reconciliation retains ambiguous work and original
identities. See [MCP file upload capacity](./MCP-FILE-UPLOADS.md) for lifecycle,
legacy handling and Media owner investigation.

The database admits one claim across service instances. Claim insertion uses
`createMany` with `skipDuplicates`, and the existing Media user row also serializes
generation capacity and cancellation checks. A claim and its asset or job are
created in one transaction. Provider calls happen after commit. Exact replay
reads the original result; an uncertain upload remains unavailable, and an
uncertain generation retains its existing job and recovery process. Claims have
no asset foreign key or expiry, so ordinary Admin asset deletion cannot release
an operation key or trigger another provider allocation.

For a key without a shared claim, Media checks both deterministic upload IDs,
the generation job and cancellation records before permitting a new allocation.
An exact existing reservation is adopted with its original ID and legacy payload
hash, including an upload whose provider response is still missing. Another kind,
payload or journey is rejected. Upload records are not enumerable by raw key,
so shared claims are adopted on demand. The additive `McpMediaLegacyUpload`
migration snapshots existing MCP upload IDs, owners, teams and bindings in one
statement before admission resumes. Admission consults these permanent bindings
when an ordinary asset is missing. Admin deletion before the first replay cannot
release a legacy key. Deleted exact uploads remain unavailable; surviving uploads
retain their original results. The snapshot has no asset foreign keys or expiry.
No existing record is deleted or reassigned by the migration.
If older code already allocated more than one kind for a key, each exact existing
reservation remains replayable. This exception only returns existing records;
the shared claim still prevents any new allocation under that key.

File operations capture the account, connection and journey authorization gates.
Before a provider allocation, the existing Media authority accepts a dispatch
permit and Media records a durable executor receipt. Withdrawal waits until
that provider call has stopped or recovery positively fences its executor.
Unsent callbacks are excluded by an atomic receipt transition; live sending
executors cannot be released merely because a deadline passed. These shared
authority/executor operations create no file upload job.
File operations do not capture the media-source generation they themselves
change. Attachment still captures that source generation and commits through
the existing edit transaction. Successful library assets survive content undo.

## Cutover and provisioning handoff

Issue #11201 adds the `McpMediaAllocation` and `McpMediaLegacyUpload` tables.
The latter preserves existing upload bindings through ordinary Admin deletion.
The previous Prisma client continues to read and write its existing tables after
migration. It does not participate in shared reservations, so do not serve new
MCP media starts from old and new Media binaries at the same time.

Before this deployment, set `MCP_MEDIA_ENABLED=false` on every API Journeys
instance and confirm its media admission is disabled. Drain already admitted
starts through their durable reservation. Before applying the activity migration
or replacing any API Media instance, require every existing MCP image-generation
job to reach a terminal state using the old workers and its original provider
identity. Admission must remain disabled throughout this drain. Run this read-only
query against the Media database and retain its zero-row result as cutover evidence:

```sql
SELECT id, state, "dispatchedAt"
FROM "McpMediaJob"
WHERE kind = 'image_generation'
  AND state NOT IN ('ready', 'failed', 'cancelled', 'transfer_expired');
```

Any returned row blocks the activity cutover, including uncertain or reconciling
jobs. Keep the old workers polling those original jobs until they finish or their
cancellation is confirmed. Age, a missing provider response, and an inactive flag
are not terminal evidence. Do not delete reservations or issue replacement starts.
Legacy jobs lack the original AI-setting generation needed to establish activity;
never backfill their identity from the current Journey settings.

After the zero-row check, apply both additive Media migrations and the Journeys
activity migration, then replace every API Media instance. Restore the Journeys
switch only after every Media instance runs the shared-reservation and activity
code. Provider polling remains independent of advisory activity bookkeeping.
Ordinary Admin uploads and generation keep their existing APIs throughout this
cutover. The release owner must record this drain evidence under #11177 before
deployment; this document does not claim that a deployed drain has run.

Rollback retains both tables, claims and legacy bindings. Keep MCP media admission
disabled while running an older Media binary; its existing behavior cannot enforce
shared keys.
Re-enable admission after restoring a version that participates in the shared
reservation. Deployment, rollback and live-provider qualification remain owned
by the feature coordinator under #11177 and #11178.

There is no staged upload backlog or issued fallback link to migrate. Start
local preview uploads afresh. New file uploads do not use `McpMediaJob`, the
`/mcp/media-jobs` transport, browser bind/resume, or `/mcp/uploads/<id>`.
The retired browser route is denied. Shared generation jobs and media selection
remain available. The Admin frontend is outside this change.

For #10941 and #10583:

- No public Media upload ingress, browser CORS route or `MCP_MEDIA_INGRESS_URL`
  is required for these file uploads. Local profile validation no longer
  requires that setting or its Admin counterpart. Remove upload-only ingress
  and bindings in the separate staging configuration change.
- `MCP_MEDIA_UPLOAD_LIMIT`, `MCP_MEDIA_STAGING_BUCKET` and
  `MCP_MEDIA_UPLOAD_TICKET_SECRET` have no role in the new file path. No bucket,
  file proxy or provider-listing recovery service is added.
- Keep the ordinary Gateway-to-Media GraphQL route, Gateway HMAC, existing Media
  credentials and the current restricted trust/authority bindings. The Users
  private route allowlist now includes POST `/internal/reads/media-upload-check`.
- Apply the generated additive Media migration before starting the new image.
  Retain generation configuration and the shared private Media permission and
  executor-fencing routes, including existing process/ECS termination checks.

## Verification and deferred checks

Run `pnpm exec nx run-many -t test-unit -p mcp-next-steps api-gateway api-media api-journeys api-users`.
The explicit manifest includes the upload client and federated upload suites.
Each owning unit controls its dependencies. Coverage includes fixed Gateway
request construction, upload authorization/reservation, accepted execution and
withdrawal races, ordinary Media resolvers, client readiness projection and
attachment source resolution. Databases, identity checks and provider responses
are controlled. These units do not establish assembled federation, a live
provider transfer or manual acceptance.

Before PR merge, record a manual branch check of one image and one video:
allocation, direct provider transfer, readiness, separate attachment and readback.
Check failed/interrupted transfers, View Only, revoked/expired connections,
ineligible people, wrong journey and foreign assets. Compare ordinary Firebase
Admin uploads. Do not record capability URLs or credentials. These observations
remain unexecuted by the coding pass and belong in its deferred feature checklist.

Repeat the fresh staging flow under #10947 after #10583 provisions the candidate.
For file uploads this supersedes the old checklist's upload-job retry/cancel and
browser fallback steps. Keep generation acceptance unchanged.

## Rejected image transfers

Issue #11140 adds a restricted report operation through the existing Gateway
Media contract and current API Users permit checks. API Media requires the
original account, connection and journey binding plus current edit authority.
Ordinary Admin uploads cannot call the reporting mutation.

Cloudflare keeps rejected direct uploads as drafts. Drafts without an accepted
report remain processing. Only an explicit `draft: true` status establishes a
draft. A matching image ID without draft or upload evidence remains unknown;
reporting and polling return `DEPENDENCY_UNAVAILABLE`, including after an
accepted report. A validated client report stores
`{source: "client_reported", reason: "UNSUPPORTED_IMAGE", httpStatus: 415}`
inside the existing `CloudflareImage.mcpUpload` metadata, preserving the binding
and payload hash. Reports and subsequent status calls return failed with the
server-owned unsupported-image message. Repeated reports are stable.

Provider readiness takes precedence. The conditional metadata write requires
`uploaded: false` and the original metadata, then rechecks completion and the
provider to handle a racing successful transfer. Unknown or unavailable status
cannot establish a reported rejection. Attachment still requires an ordinary
provider-confirmed uploaded record; reporting never makes a draft attachable.
No database column or migration is needed.
