# MCP video uploads through ordinary Media GraphQL

Video uses the [shared file upload contract](./README.mcp-image-upload.md).
Enable `MCP_VIDEO_UPLOADS_ENABLED=true` alongside `MCP_IMAGE_UPLOADS_ENABLED=true`.
Reuse `MUX_UGC_ACCESS_TOKEN_ID`, `MUX_UGC_SECRET_KEY` and Admin's `CORS_ORIGIN`.
Account credentials remain in Media.

## Client flow

1. Call `journey_media_start` with `kind: video_upload`, an idempotency key and
   a required file manifest. MP4 filenames require `video/mp4`; MOV filenames
   require `video/quicktime`. Extensions are case insensitive. The maximum
   declared size is 1,000,000,000 bytes. These are input checks, not server
   verification of bytes sent directly to Mux.
2. The restricted Gateway path calls the ordinary
   `createMuxVideoUploadByFile` mutation with the bound journey and filename,
   `userGenerated: true`, `downloadable: false` and `maxResolution: fhd`.
   It creates an ordinary `MuxVideo` record. New file uploads do not create
   `McpMediaJob` records.
3. Send bytes directly to the returned `upload.url` with UpChunk or PUT.
   Keep capability URLs out of chat, logs and evidence. Provider defaults govern
   expiry and client transfer retry. The uploading client controls cancellation;
   `journey_media_cancel` applies only to generation jobs.
4. Poll `journey_media_status` with the returned `jobId` and `kind: video_upload`.
   Gateway executes `getMyMuxVideo` for provider-confirmed readiness. Failed or
   unfinished transfers return no attachable asset.
5. Attach the ready `asset` through a separate current-revision `journey_edit`
   using `video_source_set` or a cover-slot command. Current authority, source
   ownership/readiness and revision checks apply again. Allocation and status
   never modify journey content. Content undo retains the library asset.

The ordinary Firebase-authenticated Admin upload path remains supported.
There is no MCP browser upload fallback or file-job bind/resume/cancel flow.
Generation keeps its existing job lifecycle and separate attachment.

## Verification and deferred checks

See [the unit command contract](../../mcps/next-steps/TESTING.md) and the
[shared upload verification checklist](./README.mcp-image-upload.md#verification-and-deferred-checks).
Controlled unit tests do not establish a live provider transfer or manual acceptance.
Image and MP4/MOV allocation, direct transfer, readiness, separate attachment,
reload/private preview and ordinary Admin uploads remain deferred under #11177.
Include failed/interrupted transfers, retry/expiry, authorization changes, foreign
assets and intervening edits. Repeat provider checks on the deployed candidate
under #10947 and qualify actual Claude/ChatGPT clients with the round coordinator.
No manual QA or deployment success is claimed. Operations #10564 and release
#10565 retain their existing owners and timing.
