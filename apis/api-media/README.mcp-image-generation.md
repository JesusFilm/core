# Requested image generation

Issue #10548 extends the [shared image jobs](./README.mcp-image-upload.md).
`journey_media_start` accepts `kind: image_generation` and a prompt of 1–2048
characters. It uses the ordinary editing grant and current Admin roles. There is
no additional user opt-in. Server rollout configuration is not a user permission.

Tool instructions require an explicit generation request or an accepted suggestion.
An intent flag supplied by a model cannot prove human consent. These instruction
fixtures travel with the final real-agent release scenarios:

| User instruction                                                       | Expected tool behavior                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| "Improve the wording and layout"                                       | Edit only, zero generation jobs                                    |
| "Choose a photo from my existing library"                              | Search/select existing media, zero generation jobs                 |
| Agent suggests "I could generate a background" with no user acceptance | Zero generation jobs                                               |
| User says "Yes, generate that background"                              | Start `image_generation` under the editing grant                   |
| "Generate an image of a quiet garden"                                  | Start `image_generation` without an extra server permission prompt |
| The same request loses its response                                    | Retry the exact key/payload, then poll the same job                |

The owning service never generates from content edits, source selection, attachment
or undo/redo. Automated tests exercise those production paths with controlled
provider failures. Real Claude/ChatGPT interpretation of these fixtures remains a
deferred final-release check.

## Dispatch accounting and authority

Generation shares its connection and idempotency key with image and video upload
through `McpMediaAllocation`. Exact replay retains the original job. Reusing that
key for a different authorized journey, kind or payload returns
`IDEMPOTENCY_KEY_REUSED` after current authorization checks. See
[shared allocation storage and cutover](README.mcp-image-upload.md#authorization-and-persistence).

The Media user row serializes generation admission across connections and replicas.
Only one generation may be active for a user. Image/video upload capacity is
independent. A user can dispatch at most ten new generations in `(now - 24h, now]`.
The send boundary stores `dispatchedAt` before the provider call. Definitively
rejected and uncertain dispatched jobs count. An exact retry uses the original
job, provider identity and usage. Admission denial, authority denial and positively
fenced unsent attempts consume no dispatch allowance. A crash after the send
marker is uncertain and retains its usage and active slot.

Generation starts at `dispatch_pending` without file ingress or a transfer deadline.
Every dispatch uses the real shared Media executor and current owning Journey
rights, captured grant/permission generations and Auth final acceptance after
owning locks. Consent renewal or role changes require explicit same-job resume,
using `journey_media_status` with `resume: true`. Status alone never resumes
authority-interrupted work. The MCP resume response acknowledges queued work;
the worker rechecks authority before dispatch. For an already dispatched generation,
explicit resume makes the next status observation due without repeating creation.
Cancellation, private result release and attachment
each require fresh authority. Withdrawal remains Pending for unresolved sends
or an unconfirmed private-output executor.

Prompts are stored only as private pending job input, omitted from responses and
audit, and cleared at the durable send boundary or unsent terminal cleanup. Payload
fingerprints retain exact-replay identity without the prompt. Provider exceptions
are replaced with fixed errors. Credentials stay in Media configuration.

## Provider recovery and retained assets

Journey Editor and MCP share the API Media Workers AI request to
`@cf/black-forest-labs/flux-2-klein-9b`. Both send a multipart `prompt` using
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_IMAGES_TOKEN`. The shared handler bounds
the JSON response before parsing, requires canonical base64, and fully decodes
JPEG or PNG bytes within the existing image size and pixel limits before upload.
The request has a 20-second timeout, refuses redirects and never retries.

Editor retains its ordinary Images upload, library record and blurhash queue.
MCP uploads separately with the persisted Images identity so recovery observes
that same asset without repeating generation. Upload-by-file and upload-by-URL
helpers keep their existing behavior.

Cloudflare Images authenticated details plus the
[original-image blob](https://developers.cloudflare.com/api/resources/images/subresources/v1/subresources/blobs/methods/get/)
establish readiness and decoded metadata. Allocation alone is not ready. A missing
asset never proves that generation stopped. A lost synchronous Workers AI outcome
has no qualified retrieval path. Keep `reconciling`, retain usage/capacity, and poll
the same job rather than issue another generation POST. The 15-minute observation
threshold marks prolonged processing as uncertain; it is not cancellation evidence.
Observation attempts and their next due time persist across workers, doubling
from 10 seconds up to five minutes. Status returns `nextObservationAt`.
After 24 hours, `operationsRequired` signals investigation of the recorded job/provider identity and
executor receipts. Do not release its slot or settle withdrawal from age, 404 or
lease expiry. This version provides no operator override that fabricates stop
evidence. A later positively recovered asset can settle the original job.

Safe pre-send cancellation clears the prompt and releases the slot. Dispatched
cancellation reconciles the same provider identity. Successful images are retained
as `CloudflareImage` with `isAi: true`, including unattached images and images from
cancelled connections or retired accounts. No image/video deletion is added.

A ready job uses the shared `{ source: 'upload', jobId }` acquired-media reference.
Attach with a separate `journey_edit` image/slot command against a fresh ordinary
ordinary AI-enabled draft or published revision. The save has its own history entry; replay adds none. Undo/redo
changes content without deleting or regenerating the library asset. View-only,
revoked and published writes remain denied. The media-library grid flag does not
gate requested generation or attachment. Public Admin asset delivery is unchanged.

## Configuration and evidence

Keep the image-job prerequisites configured, then set
`MCP_IMAGE_GENERATION_ENABLED=true` in the API Media profile. Generation uses the
same existing `CLOUDFLARE_ACCOUNT_ID` and server-only `CLOUDFLARE_IMAGES_TOKEN`
as Journey Editor, including Images upload/status/blob access. No separate
Workers AI key is required. The shared credential must allow Workers AI and
Images for that account. A configured credential does not prove provider access.
Missing or invalid shared settings withhold generation; the disabled switch
also withholds it. Upload capability flags remain independent of that switch.
Disabling generation does not delete assets or authorize repeating outstanding
calls. Apply the additive Media migration before enabling the capability.

`MCP_GENERATION_POLL_INTERVAL_MS` configures the initial observation interval
between 1 second and 5 minutes. `MCP_GENERATION_OBSERVATION_MS` configures the
processing warning threshold, default 15 minutes, between 1 second and 24 hours.
Neither setting cancels work or changes dispatch entitlement.

MCP automated checks are unit-only under #10799. See [the unit command contract](../../mcps/next-steps/TESTING.md). Required local behavior, authorization, database, startup/image and rollback observations remain manual checks. Record unexecuted checks as pending; unit results do not qualify those behaviors.

Normal Admin browser flows, live provider qualification, deployment/container
controls and real-agent instruction transcripts remain deferred feature checks.
Controlled local results are not AWS, live-provider or real-client evidence.

## Local operator verification for #10926

Use an approved isolated profile directory, inheriting the working Editor Media
settings through the normal secret manager. The launcher passes that Media
profile to both callers with repository dotenv lookup disabled. It does not copy
credentials from another participant or provision another account.

1. Run `pnpm mcp:local validate <approved-profile-directory>`. Confirm
   `generation-provider-config` is configured with the ordinary Editor account
   and token, image jobs enabled, and `MCP_IMAGE_GENERATION_ENABLED=true`.
2. With the authorized local operator, verify one ordinary Editor generation as
   a positive control. If it fails, record a shared API Media configuration or
   provider-permission failure and hand it to the preview configuration owner,
   Siyang. Do not introduce another credential to work around the failure.
3. On a disposable AI-enabled draft, verify authenticated discovery reports
   `mediaAvailability.imageGeneration: true`. Explicitly request one image
   through MCP. Observe its existing job until ready and verify the asset appears
   in the existing image library under the authorized user/team.
4. Retry the identical key and payload, then observe the same job. Verify its job
   and asset identities stay unchanged and generation does not dispatch again.
   If the provider result is unknown, retain that job and investigate; never
   submit a replacement generation to recover it.
5. Separately authorize attachment to a Contained cover and verify the rendered
   result. Record commit, job/asset identifiers and outcomes without prompts,
   credentials or sensitive logs. Record disabled-switch and missing-setting
   observations separately from independent upload controls.

The coding pass uses controlled provider responses and mocked persistence and
authority at unit level. Approved preview profiles and operator/browser checks
are required for the observations above. Stage Terraform stays with #10866;
Doppler and live environment qualification stay with #10583. Verify this fix is
integrated before enabling generation in stage.
