# Video upload jobs

Video uses the [direct provider job contract](./README.mcp-image-upload.md).
Enable `MCP_VIDEO_UPLOADS_ENABLED=true` alongside `MCP_IMAGE_UPLOADS_ENABLED=true`.
Reuse `MUX_UGC_ACCESS_TOKEN_ID`, `MUX_UGC_SECRET_KEY` and Admin's `CORS_ORIGIN`.
The authenticated callback still uses `/mcp/mux-callback` and the separate
`MCP_MUX_WEBHOOK_SECRET`. Account credentials never leave Media.

`journey_media_start` with `kind: video_upload` admits one immutable manifest and
operation key. Ordinary Admin input validation accepts MP4/MOV up to
1,000,000,000 bytes. This is declared client input, not a server byte guarantee.
The same two active upload/processing slots cover image and video across
connections. A missing manifest waits for the original user's Admin continuation.

Media reuses `createVideoByDirectUpload(true, ...)` with Admin's ordinary UGC
encoding, public playback, CORS and resolution options. Its stable media identity
is provider passthrough. The existing `MuxVideo` record keeps the upload ID;
the signed upload capability stays in protected job metadata, outside public
library projections. The client sends bytes directly with UpChunk or PUT. The
Admin continuation uses the same job and the ordinary 5120 KiB UpChunk setting.
There is no Media stream, S3 staging, forwarding ticket or file proxy.

A durable sending marker precedes the only allocation attempt. A missing response
never permits another allocation. Authenticated status uses the known upload ID
or the existing bounded passthrough search of twenty pages with one hundred
uploads per page. Absence, lost responses and malformed status stay unknown and
retain capacity. Missing capability output cannot be recovered by changing the
operation key. Explicit resume rechecks authority and preserves the same job.

`provider_allocated` means waiting for the file. `processing` means Mux created
an asset and is preparing it. `ready` additionally requires authenticated ready
status, public playback, a video track and at least three seconds of duration.
Processing observed after six hours is reported as `reconciling`, not failure.
The provider's default upload timeout governs transfer; the job reports a
conservative expiry estimate and does not add a new application deadline.

Admin cancellation aborts the local UpChunk instance. It does not call Mux cancel
or revoke an already-issued URL. Provider processing may finish, and a successful
asset remains in the library. Confirmed provider error/cancellation/timeout is
mapped separately from unknown status. Callback HMAC/timestamp verification is
unchanged; callbacks are hints for authenticated status reconciliation. They
cannot declare readiness or grant output or attachment authority.

A ready job returns `{ source: 'mux', videoId }` for the existing
`video_source_set` or cover-slot command. Current dynamic Edit authority, ordinary
AI-enabled draft/published eligibility, source ownership/readiness and current
revision are required. Published attachment and undo/redo use the existing public
invalidation protocol. History changes content and retains the library asset.

See [the unit command contract](../../mcps/next-steps/TESTING.md).
Units cover provider helper/options, state mapping, current authority, exact
retry identity and late reconciliation with controlled dependencies. Actual
provider transfer/expiry/interruption/callback, signed-in fallback, distributed
recovery, image startup, video rendering/playback and Claude/ChatGPT qualification
remain the separately recorded deferred feature checks. No live playback or
trimming result is claimed here. Operations #10564 and release #10565 retain
their existing owners and timing.
