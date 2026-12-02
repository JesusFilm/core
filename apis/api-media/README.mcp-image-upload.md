# Direct provider upload jobs

`journey_media_start` creates one durable image upload, video upload or explicitly
requested generation job. File bytes for uploads go directly from the client to
Cloudflare Images or Mux. Media, MCP and Admin metadata routes never receive or
persist file chunks. Ordinary library, history, Unsplash and generation paths
keep their existing owning services.

## Client flow

1. Start an upload with the existing file manifest and an exact idempotency key.
   Without a manifest the job waits for the signed-in Admin continuation to bind
   one file. Bind is immutable. Its hash describes client input identity; Media
   does not verify a hash of bytes that never pass through it.
2. An authorized start with a manifest or explicit same-job resume allocates
   through Admin's `createImageByDirectUpload` or `createVideoByDirectUpload`.
   UGC Mux options, CORS configuration and public delivery match Admin. The only
   extra provider option is the stable job identity. The existing Admin team
   resolver preserves personal ownership for direct journey editors without team
   membership; its library team decision is pinned before dispatch and reused
   during late reconciliation. Allocation SDK retries are
   disabled and HTTP observation is bounded to ten seconds to preserve the
   existing no-duplicate-send protocol. These are allocation controls, not a
   custom file-transfer deadline.
3. Protected output includes `upload.provider`, `upload.url`, `upload.method`
   and `upload.encoding`. Images uses POST multipart field `file`; Mux uses PUT
   with UpChunk's ordinary 5120 KiB chunks. These are provider transfers. MCP JSON
   does not forward a binary chat attachment. A capable client needs access to
   the actual local file and a binary transfer implementation.
4. Keep the capability URL in the uploader's machine-readable result, out of
   chat, logs, evidence and public library records. Provider account credentials
   stay in Media. `adminLink` contains only the job ID and no credential.
5. Poll `journey_media_status`. Allocation, provider processing, unknown outcome
   and ready are distinct. Only authenticated provider status establishes ready.
   Attach through a separate current-revision `journey_edit` using the ready
   source. Image/Card-background/video edits and history reuse existing planners.
   Published saves and undo/redo commit the existing public invalidation intent.

Two upload/processing jobs per user and one active generation across connections
remain the defaults. Generation requires an explicit user request, counts ten
new dispatched jobs per rolling 24 hours, and counts dispatched failures. Exact
retries retain the job, usage and provider identity. Restoration of permission or
consent never restarts an upload automatically. Generation retains its existing
background observation and reconciliation behavior.

## Admin parity and authority

Manifest size/type checks describe client input, not server-enforced byte limits.
Images uses the shared Admin image hook's formats and 10,000,000-byte default;
ordinary journey video input allows MP4/MOV up to 1,000,000,000 bytes. Actual file
acceptance and restrictions belong to the providers. No whole-file resume or
additional one-hour application transfer guarantee is promised.

The existing helper supplies provider expiry defaults. Images defaults to thirty
minutes unused and Mux to one hour. `providerExpiresAt` is a conservative estimate
from the allocation's send boundary, marked `expiryIsEstimate`; it is also the
cutoff for disclosing that URL again. It is not proof that an in-flight transfer
stopped. See [Images direct uploads](https://developers.cloudflare.com/images/storage/upload-images/direct-creator-upload/)
and [Mux direct uploads](https://www.mux.com/docs/api-reference/video/direct-uploads).

The signed-in `/mcp/uploads/<job-id>` continuation checks the original Firebase
identity and current originating connection. Every metadata request requires
explicit Firebase JWT authorization, private/no-store responses and the configured
Admin origin when an Origin is present. Cookies and retired ingress tickets are
not authority. GET observes, POST bind binds the manifest, POST resume explicitly
continues the same job, and POST cancel records cancellation. PUT is rejected.
The browser transfers directly to the same allocated provider URL, posts image
multipart data or uses UpChunk, then observes Media's provider-confirmed result.

Cancellation aborts the local transfer, as Admin does. It does not call a new
provider cancellation endpoint or revoke an already issued capability. Dispatched
or uncertain work keeps its job/capacity until authoritative reconciliation.
Successful assets remain library assets even after cancel, disconnect, account
retirement, unused attachment or content undo. No asset sweeper is added.

Auth independently checks current identity, dynamic policy/version, originating
connection, Edit mode, expiry, revocation and captured permission generations.
Media independently checks the signed-in account, terms, ordinary eligible draft
or published journey, current ACLs, owning team and Allow AI editing. Dispatch,
protected status/output and fallback repeat these checks. Source resolution also
requires readiness, provenance, owner rights and existing provider/feature rules.
Attachment checks those sources under the parent's source gate, current journey
permission/generation and revision. Accepted short actions and physical protected
output retain their existing settlement receipts. Provider reconciliation can
finish after withdrawal, but cannot grant private output or attachment access.

A missing allocation response is unknown, never permission to allocate again.
Authenticated Mux listing or Images details reconcile the existing identity.
A lost capability may be unavailable even when the allocation exists. Keep that
job and its capacity; do not use a new key as recovery. The optional Admin path
cannot bypass this uncertainty or extend the original provider expiry.

## Configuration, cutover and rollback

Keep the existing participant secrets, URLs and provider settings.
`MCP_MEDIA_INGRESS_URL` now identifies only the Admin metadata continuation origin.
`MCP_MEDIA_STAGING_BUCKET` and `MCP_MEDIA_UPLOAD_TICKET_SECRET` are retired.
No MCP bucket, file proxy, IAM write grant or replacement upload service is needed.
Shared AWS libraries used by other Media paths remain. This branch introduces no
infrastructure resources, destructive schema change or data migration.

Before enabling this code against any existing local fixture, inventory:

- Active `McpMediaJob` uploads without metadata transport `direct-provider-v1`.
- `McpMediaChunk` rows and associated private objects, including stored flags.
- `McpMediaExecution` staging/writing/cleanup states and unreported dispatches.

`verifyCutover` fails closed for active legacy uploads or staging/cleanup receipts.
New jobs carry the transport marker. No worker converts, deletes or replays old
staged work. Keep the old runtime and its private configuration available until
an owner has reconciled dispatched work and positively settled or cancelled each
unfinished legacy job. Preserve unresolved objects/receipts and successful assets.
Archive only redacted counts/states; never copy capabilities or file content into
evidence. If any legacy work remains unresolved, keep this upload runtime disabled
for that fixture. Do not run old and new upload writers together.

Rollback stops only the isolated new workers and disables job admission. Preserve
new jobs/receipts/library assets and reconcile known provider identities first.
The old staged runtime must not process direct-provider jobs. Restore its prior
code/configuration only against its preserved legacy fixture, or use a separate
fresh per-issue fixture. Never reset a shared database or replay uncertain work.

Automated MCP checks remain units of individual owners with mocked dependencies.
See [the unit command contract](../../mcps/next-steps/TESTING.md). Run:
`pnpm exec nx run-many -t test-unit --projects=api-media,api-journeys,api-users,mcp-next-steps,journeys-admin`.
Actual HTTP/process/database/provider transfers, rendered image/background/video,
normal sign-in/consent and Claude/ChatGPT qualification remain separately recorded
manual feature checks. Unit success does not establish those observations.
