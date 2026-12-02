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

## Current local topology

Use [the API Users cutover workflow](LOCAL_AUTHORIZATION.md) for configuration,
provisioning, full normal API composition, public/private endpoint bindings,
preflight, bounded shutdown, fresh approval and explicit rollback. That workflow
supersedes this document's original standalone Auth startup. No Auth process is
part of normal local startup; API Users owns the authority and its restricted
Users-backed persistence. Admin uses the public issuer while server callbacks
use the private Users origin.

For source selection, enable Media in both Journeys and Media, retain normal
Admin provider settings, and configure the matching read/permission/transport
credentials and public trust binding. The full normal API topology retains Media
even in content-only MCP mode. Intentional content-only mode sets both
`MCP_MEDIA_ENABLED` flags false and leaves upload/generation/video flags off.

The current staged job runtime remains behind #10768's direct provider cutover.
The local checker refuses staged uploads with
`local-upload-transport-awaiting-10768`; it does not provision a bucket or claim
that direct uploads are implemented. Generation and video currently depend on
that job runtime. Keep their existing authorization and provider restrictions.

MCP readiness describes transport admission, not Media or provider success.
Authorized reads and discovery report disabled, unavailable or configured Media
capabilities. An unavailable participant withholds Media tools while current
content-only reads and edits remain usable. Provider credentials being configured
never proves a live provider request succeeded. The public ingress URL used by
any applicable controlled upload observation must match Media and Admin and be
reachable from the browser origin.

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
   Record staged upload/generation limitations as awaiting #10768 where applicable.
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

## Historical #10795 coding evidence

The verified starting revision was `251ac514a5aac6092d0bc85a4ad824de07193552`,
including prerequisite #10799 through PR #10801. The unit command is:

```sh
pnpm exec nx run-many -t test-unit --projects=api-media,api-journeys,mcp-next-steps
```

The PR records final test counts and checked commit. Isolated configuration,
signature/binding, mocked refusal/malformed-response, discovery and redaction
units run without service listeners or provider effects. Actual Gateway/Media
boundary reproduction, connected Admin/MCP handlers, SQL/worker behavior,
attachment/history persistence, service loss/recovery and browser acceptance have
not been executed in this coding container. Approved local profiles, Firebase
identities and a dedicated Redis fixture were not supplied. These checks remain
pending under the initial feature-buildout exception, not passed or waived.
