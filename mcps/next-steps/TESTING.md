# MCP unit checks and branch verification

Issue #10799, under #10153, limits MCP automated verification to unit tests. A unit exercises one module with controlled dependencies, fake clocks or callbacks. Mocked identity/network React component tests count. Listeners, real databases, browsers, provider streams, service processes and application containers do not. Do not recreate the removed suites, rename them as units or keep them skipped.

## Command contract for ready tickets

Follow-ups name their affected owners and useful behavioral unit cases. Run from the repository root:

```sh
pnpm exec nx run-many -t test-unit --projects=<affected-owners>
```

The owners are mcp-next-steps, api-users, api-journeys, api-gateway, api-media and journeys-admin. Each project's explicit test-unit target runs `tools/scripts/test-mcp-unit.mjs <owner>`, which uses its `vitest.unit.config.mts`. The configs reuse existing mock setup and select only the exact files in `tools/scripts/mcp-unit-suites.json`. Add a meaningful owning-module unit file there when implementing new behavior. Required files must exist and each must execute tests. Missing/empty files, failed processes, incomplete reports, retries, skips and todos cannot report success. Targets are uncached and discard their prior JSON result before execution.

Reports live in `coverage/unit-results/<owner>/tests.json`. Cobertura remains at the existing owning-workspace locations. Admin coverage includes its production src and pages directories. Unit coverage includes untested source and does not incorporate removed full-path hits or retain their thresholds. The mcp-next-steps unit config also covers the retained offline declaration and mocked operator command units. The new gateway units mock owner fetch and exercise restricted credential denial, bound forwarding and redacted failure handling. Other ordinary workspace test targets and unrelated integration/browser suites retain their existing scope.

The MCP unit workflow runs this inventory without application containers or databases. It generates Prisma clients as build artifacts, then retains unit reports. The portable runtime workflow only compiles/builds an image. The main workflow keeps its existing complete workspace/shard checks with the authority units sharded once under API Users. Deleted integration reports are no longer required.

The JSON reporter records Vitest's retry count in each assertion's `meta.mcpRetryCount`. The gate requires zero retries and no retained failure messages, even when the final assertion status is passed. The `mcp-next-steps` inventory includes `tools/scripts/test-mcp-unit.spec.mjs`, which checks the runner contract using the pinned Vitest version. These fixtures run through the existing MCP unit workflow.

## Review-round inventory additions under #11197

The six Admin specs below use controlled Apollo/network or React Flow dependencies, synthetic identities, local cache state and clocks. They belong in `journeys-admin.files` alongside the existing component units:

- `apps/journeys-admin/src/components/ConnectedAgents/formatConnectionExpiry.spec.ts`
- `apps/journeys-admin/src/components/Editor/Slider/JourneyFlow/CommittedJourneyFocus/CommittedJourneyFocus.spec.tsx`
- `apps/journeys-admin/src/components/Editor/Toolbar/PublishButton/PublishButton.spec.tsx`
- `apps/journeys-admin/src/components/PrivateJourneyPreview/PrivateJourneyPreview.spec.tsx`
- `apps/journeys-admin/src/libs/apolloClient/EditorSnapshotLink.spec.ts`
- `apps/journeys-admin/src/libs/apolloClient/MutationActivityLink/MutationActivityLink.spec.ts`

The backend review applies #10799's individual-module boundary, even when every external dependency is mocked:

| Spec                                                               | MCP unit selection | Boundary and existing workspace suite                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apis/api-journeys/src/lib/syncMailChimp.spec.ts`                  | Included           | Calls one adapter with mocked Mailchimp configuration/member upserts. No provider request, listener or database.                                                                                                                                                                                            |
| `apis/api-users/src/schema/userDelete/userDeleteConfirm.spec.ts`   | Excluded           | Builds a Pothos subgraph and executes a GraphQL subscription through real deletion/resume services. Prisma, Firebase, lookup and authority fetch are controlled, but this covers subscription/service integration. Retained by `apis/api-users/vitest.config.mts` and the ordinary `api-users:test` target. |
| `apis/api-journeys/src/schema/journey/journeyPrivacy.spec.ts`      | Excluded           | Uses `test/client.ts` and the assembled Yoga schema for public, Admin, federation, theme and lifecycle operations. Retained by `apis/api-journeys/vitest.config.mts` and the ordinary `api-journeys:test` target.                                                                                           |
| `apis/api-journeys/src/schema/journey/journeyPrivacyCache.spec.ts` | Excluded           | Uses the same assembled Yoga app with production cache plugins to compare authorized and unauthorized responses. Retained by the same ordinary Journeys suite.                                                                                                                                              |

The privacy client binds `yoga.fetch` to an in-process HTTP executor. It opens no listener, but schema/plugin/resolver integration exceeds an isolated module unit. These existing workspace cases stay in their supported suites; no MCP integration runner is added.

Run `pnpm exec nx run-many -t test-unit --projects=journeys-admin,api-journeys,api-users` and verify each selected file has nonzero passed assertions in its owner's `coverage/unit-results/<owner>/tests.json`. Keep the `McpImageUpload.spec.tsx` inventory removal from #11186 when reconciling these additions. That retired component's removal is owned by #11186; its obsolete inventory and guide entries are removed here too so either merge order preserves the deletion.

## Review-round inventory correction under #11270

Nine additional assembled GraphQL specs remain in the ordinary workspace suites,
but are excluded from the MCP inventory. Their existing assertions are retained.
The replacements exercise owning modules with controlled dependencies:

| Ordinary workspace spec                 | Isolated MCP coverage                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `journeyDuplicate.mutation.spec.ts`     | `journeyCreation.unit.spec.ts` checks inherited AI state reset and draft/publication choices.                                                                                                                                                                                              |
| `journeyCreate.mutation.spec.ts`        | `journeyCreation.unit.spec.ts` checks ordinary/starter routing; `createAiStarterJourney.spec.ts` checks seed-before-publish, authorization and retry recovery.                                                                                                                             |
| `adminSaveRouting.spec.ts`              | `adminActionScope.spec.ts` checks request correlation; existing `adminJourneySaves.spec.ts` and `journeyEditEvents.spec.ts` check persisted change capture.                                                                                                                                |
| `getJourneyProfile.query.spec.ts`       | `journeyProfile.unit.spec.ts` checks current-account reads, including nullable banner dismissal.                                                                                                                                                                                           |
| `journeyProfileUpdate.mutation.spec.ts` | `journeyProfile.unit.spec.ts` checks account-bound updates and missing-profile denial.                                                                                                                                                                                                     |
| `journey.aiEditingEnabled.spec.ts`      | `journeyAiEditing.spec.ts` checks the badge access decision without coordinator or revision reads.                                                                                                                                                                                         |
| `journeyAiEditingSchema.spec.ts`        | Existing `journeyAiEditing.spec.ts`, `mcpDiscovery.spec.ts`, `adminJourneyUpdates.spec.ts` and `mcpPermissions.spec.ts` cover private state, membership, update markers and permission coordination. Assembled schema validation and cache-plugin behavior remain ordinary-suite coverage. |
| `cloudflare/image/image.spec.ts`        | `image.unit.spec.ts` checks resolver routing/completion; `mcpImageUploadStatus.spec.ts` checks provider readiness, binding, sanitized failures and report races.                                                                                                                           |
| `mux/video/video.spec.ts`               | `video.unit.spec.ts` checks allocation routing, terminal upload states and playable-asset decisions. Existing upload and job units retain their owning decisions.                                                                                                                          |

The new resolver units record only their module's field definitions through
`libs/yoga/src/fieldBuilder.mock.ts`. They construct no schema and execute no GraphQL
request, Yoga app or cache plugin. The helper does not enforce Pothos auth scopes;
the retained ordinary suites verify that integration.

Run `pnpm exec nx run-many -t test-unit --projects=api-journeys,api-media --parallel=2`.
The strict runner checks every selected file has nonzero passing assertions and
no skipped, todo or retried cases. Both owners now emit JSON source coverage and
declare `coverageSources` in the manifest, so the runner also rejects missing
execution of the owning decision modules. Branch hits in that report distinguish
the pending, success and denial paths exercised by the focused cases.

Run the ordinary configs with their workspace roots to retain schema/plugin
coverage: `pnpm exec vitest run --root apis/api-journeys --config "$PWD/apis/api-journeys/vitest.config.mts"`
and the equivalent command for `api-media`. These configs still discover all nine
specs listed above; no integration runner or policy exception is added.

## Historical #10799 inventory

Current MCP source and unit reports live under `mcps/next-steps` and `coverage/mcps/next-steps`; use owner `mcp-next-steps`. Former names below identify historical evidence. The current inventory is `tools/scripts/mcp-unit-suites.json`, including isolated runtime decision units with a mocked HTTP server and fake timers.

This section records #10799 at its original revision. Removed paths and commands are historical, not current test owners. For #10781, all ten authority unit files now belong to `api-users/src/authorization`; see [the retirement inventory](../../apis/api-users/AUTHORIZATION-RETIREMENT.md). The standalone wrapper case was retired with its implementation.

Audited feature head `77aeb6444050c98653dd264016593afc132dee7b`. The 34 surviving existing unit files below were present before cleanup. Three mixed files also contained one non-unit case each: authoringFeatures spawned an identity process, authoringAuthority opened a callback listener, and mcpMediaExecutor spawned a process. Those cases were removed while preserving their unit cases. Media executor stop decisions now use mocked procfs and liveness responses, including PID reuse and ESRCH, without a process fixture. The acceptance command file retained its four offline units and lost its database-runner/configuration units and full-path execution case. The obsolete coverage-verifier units were removed with their exclusive full-path report consumer. Gateway adds one useful unit file. No former full-path file is relabeled as a unit.

Selected post-cleanup run on 1 December 2026, Node 24.21.0, pnpm 10.33.4, Vitest 4.1.10: all 35 files and 394 tests passed, zero failed/skipped/pending/todo. Prisma clients were generated locally before the successful run. Earlier missing-client and removed-helper import failures were corrected and rerun. Before-cleanup real-service suites were inventoried from source, not executed. Their past reports are historical evidence, not current coverage.

| Owner          | Unit files | Passed tests |
| -------------- | ---------: | -----------: |
| api-auth       |          3 |           25 |
| api-mcp        |         12 |          128 |
| api-users      |          1 |            8 |
| api-journeys   |          5 |           92 |
| api-gateway    |          1 |            3 |
| api-media      |          6 |           99 |
| journeys-admin |          7 |           39 |

### api-auth

- `apis/api-auth/src/config.spec.ts`
- `apis/api-auth/src/consent.spec.ts`
- `apis/api-auth/src/identity.spec.ts`

### api-mcp

- `apis/api-mcp/src/acceptance.spec.ts`
- `apis/api-mcp/src/authoringAuthority.spec.ts`
- `apis/api-mcp/src/authoringCapabilities.spec.ts`
- `apis/api-mcp/src/authoringFeatures.spec.ts`
- `apis/api-mcp/src/config.spec.ts`
- `apis/api-mcp/src/protocolCancellation.spec.ts`
- `apis/api-mcp/src/reads.spec.ts`
- `apis/api-mcp/src/release.spec.ts`
- `apis/api-mcp/src/shutdown.spec.ts`
- `tools/scripts/mcp-acceptance.spec.mjs`
- `tools/scripts/mcp-operations.spec.mjs`
- `tools/scripts/mcp-release.spec.mjs`

### api-users

- `apis/api-users/src/schema/userDelete/service/retireMcpAccount.spec.ts`

### api-journeys

- `apis/api-journeys/src/lib/mcpFormDestinations.spec.ts`
- `apis/api-journeys/src/lib/mcpMedia.spec.ts`
- `apis/api-journeys/src/lib/mcpPermissions.spec.ts`
- `apis/api-journeys/src/lib/mcpReadPage.spec.ts`
- `apis/api-journeys/src/lib/mcpStructure.spec.ts`

### api-gateway

- `apis/api-gateway/src/mcpReads.spec.ts`

### api-media

Current #10957 additions cover ordinary image/video GraphQL through Gateway,
restricted identity and ownership checks, readiness and separate source resolution.
Generation retains the #10768 job authority and reconciliation tests. The live
inventory is `tools/scripts/mcp-unit-suites.json`; the counts above are the
historical #10799 baseline. Retired staging storage units and the orphaned
real-process output executor were removed with their exclusive runtime.

- `apis/api-media/src/lib/mcpMediaJobs.spec.ts`
- `apis/api-media/src/lib/mcpMediaSources.spec.ts`
- `apis/api-media/src/lib/mcpMediaJobHttp.spec.ts`
- `apis/api-media/src/schema/cloudflare/image/service.spec.ts`
- `apis/api-media/src/schema/mux/video/service.spec.ts`

- `apis/api-media/src/lib/mcpImageGenerationProvider.spec.ts`
- `apis/api-media/src/lib/mcpImageUploadAdapters.spec.ts`
- `apis/api-media/src/lib/mcpMediaExecutor.spec.ts`
- `apis/api-media/src/lib/mcpMediaProviders.spec.ts`
- `apis/api-media/src/lib/mcpMediaUpload.spec.ts`
- `apis/api-journeys/src/lib/mcpMediaUploadClient.spec.ts`
- `apis/api-media/src/schema/mux/video/video.unit.spec.ts`

### journeys-admin

#11186 removes the retired browser-upload component and its unit from this list
and the live manifest. Coordinate other Admin inventory additions under #11197.

- `apps/journeys-admin/src/components/AgentConsent/AgentConsent.spec.tsx`
- `apps/journeys-admin/src/components/ConnectedAgents/ConnectedAgents.spec.tsx`
- `apps/journeys-admin/test/pages/agents.spec.tsx`
- `apps/journeys-admin/test/privatePreview/application.spec.tsx`
- `apps/journeys-admin/test/privatePreview/previewApi.spec.ts`
- `apps/journeys-admin/test/privatePreview/previewPage.spec.tsx`

## Removed inventory

The list includes complete suites, their exclusive fixtures/configs/runners and deleted workflow orchestration. The privacy and shared-revision database suites came from the MCP foundations #10551/#10552 and subsequent MCP edits. Their production migrations/triggers remain. Unrelated custom-domain database tests and other application browser suites remain unchanged. Generation's integration config reused the removed image-upload suite plus the retained isolated Media generation-adapter unit.

- `apis/api-auth/test/fixture-process.ts`
- `apis/api-auth/test/grantedAppearance.spec.ts`
- `apis/api-auth/test/grantedEdits.spec.ts`
- `apis/api-auth/test/grantedForms.spec.ts`
- `apis/api-auth/test/grantedImageUpload.spec.ts`
- `apis/api-auth/test/grantedMedia.spec.ts`
- `apis/api-auth/test/grantedReads.spec.ts`
- `apis/api-auth/test/grantedStructure.spec.ts`
- `apis/api-auth/test/grantedStructureFixture.ts`
- `apis/api-auth/test/grantedVideoUpload.spec.ts`
- `apis/api-auth/test/http.spec.ts`
- `apis/api-auth/test/operations.spec.ts`
- `apis/api-auth/test/runCoverage.ts`
- `apis/api-auth/test/verifyCoverage.spec.ts`
- `apis/api-auth/test/verifyCoverage.ts`
- `apis/api-auth/vitest.appearance.config.mts`
- `apis/api-auth/vitest.edits.config.mts`
- `apis/api-auth/vitest.forms.config.mts`
- `apis/api-auth/vitest.image-generation.config.mts`
- `apis/api-auth/vitest.image-upload.config.mts`
- `apis/api-auth/vitest.media.config.mts`
- `apis/api-auth/vitest.operations.config.mts`
- `apis/api-auth/vitest.structure.config.mts`
- `apis/api-auth/vitest.video-upload.config.mts`
- `apis/api-mcp/test/authoring-provider-process.ts`
- `apis/api-mcp/test/fixture-process.ts`
- `apis/api-mcp/test/fixture.ts`
- `apis/api-mcp/test/granted-read-process.ts`
- `apis/api-mcp/test/qualify-image.ts`
- `apis/api-mcp/test/replicas.spec.ts`
- `apis/api-mcp/src/protocol.spec.ts`
- `apis/api-mcp/src/runtime.spec.ts`
- `apis/api-mcp/src/authoringProvider.spec.ts`
- `apis/api-auth/src/permissions.spec.ts`
- `apis/api-mcp/vitest.acceptance.config.mts`
- `apps/journeys-admin-e2e/src/e2e/agents/connection.spec.ts`
- `apps/journeys-admin-e2e/src/e2e/agents/private-preview.spec.ts`
- `tools/scripts/test-mcp-appearance.mjs`
- `tools/scripts/test-mcp-edits.mjs`
- `tools/scripts/test-mcp-image-generation.mjs`
- `tools/scripts/test-mcp-image-upload.mjs`
- `tools/scripts/test-mcp-media.mjs`
- `tools/scripts/test-mcp-operations.mjs`
- `tools/scripts/test-mcp-structure.mjs`
- `tools/scripts/test-mcp-video-upload.mjs`
- `tools/scripts/mcp-acceptance-local.mjs`
- `tools/scripts/mcp-acceptance-config.mjs`
- `.github/workflows/mcp-acceptance.yml`
- `.github/workflows/mcp-edits.yml`
- `.github/workflows/mcp-read-coverage.yml`
- `.github/workflows/mcp-operations.yml`
- `apis/api-journeys/integration/journeyPrivacy.spec.ts`
- `apis/api-journeys/src/lib/journeyRevision/journeyRevision.integration.spec.ts`
- `apis/api-journeys/test/revisionDatabase.ts`
- `apis/api-journeys/vitest.integration.config.mts`
- `apis/api-journeys/vitest.privacy.config.mts`
- `.github/workflows/journey-revisions.yml`

Partial removals: `apis/api-mcp/test/helpers.ts` keeps only the config factory needed by read-session units; HTTP utilities are gone. The three mixed files above retain their unit cases. `tools/scripts/mcp-acceptance.spec.mjs` retains offline artifact/manifest units. `apis/api-mcp/src/acceptance.ts` loses only its automated local suite map; evidence declarations and validators remain. `tools/scripts/mcp-acceptance.mjs` keeps plan/verify-stage and artifact integrity validation, and removes local execution/report collection. `mcp-runtime.yml` loses container endpoint startup/qualification and qualification artifacts, preserving compilation/image building.

## Manual observations for this cleanup

These observations used the freshly built local bundles and only synthetic issue-local state. They are deliberately narrower than assembled authorization or distributed settlement proof.

- Built api-auth and api-mcp. Generated Auth, Users, Journeys, Media and Languages Prisma clients without a database connection. No schema/query changed, so GraphQL/codegen regeneration is unnecessary.
- Created only `auth_issue_10799` and its restricted runtime role on the existing localhost PostgreSQL server. Applied all committed Auth migrations and production runtime grants. Restricted-role CREATE TABLE was denied with SQLSTATE 42501. A synthetic gate was visible inside a transaction and absent after ROLLBACK. This proves only that local transaction/role observation, not the cross-service save rollback protocol.
- Started the Auth bundle at loopback port 14800 using a synthetic Firebase key/project and the restricted database role. No Firebase/provider request was made. Health and readiness returned 200. Wrong operator credentials returned 403 OPERATION_DENIED.
- Used the existing operator CLI against this synthetic authority. Status returned zero accepted/pending work; admission closed at generation 1, stale generation 0 reopen was rejected, and generation 1 reopen succeeded at generation 2. No running service was restarted or deployed.
- Started the MCP bundle at loopback port 14799 with data tools disabled. Health/readiness returned 200 and reported dataTools false. Legacy initialization returned 200 with an unavailable-data instruction. Untrusted Origin returned 403. Invalid auth-mode startup exited 1 with a fixed startup_failed event and no raw configuration error.
- The existing offline release command accepted the synthetic current/previous manifests and printed an unexecuted rollback declaration. This does not establish that a deployed rollback ran.

## Required pending checks

Preserve each follow-up's applicable local behavior, authorization, database, image/startup and rollback acceptance checks. Use synthetic issue-specific state and existing operational commands; record source, participants, controlled adapters, expected/observed state and pass/fail/pending. A missing setup or unexecuted check stays pending, and unit success never clears it.

For this cleanup, full compatible-participant OAuth/grant/read/edit/withdrawal and permission races, publication fencing, owning transaction rollback, provider uncertainty/recovery, process replacement/drain with accepted work, and image execution/digest qualification remain pending. The local observations above cover basic startup, restricted Auth database use and operational generation controls only. Docker/Podman are unavailable in this runner; host image execution stays on the supervising chat's checklist. Approved development Firebase accounts, normal Admin/browser and real-provider checks remain pending with their existing owners. These are still local branch requirements where applicable, rather than claims deferred to release by deleting their suites.

Later AWS stage, ingress, real Claude/ChatGPT, human acceptance and release review gates keep their existing ownership/timing under #10583/#10565. This issue authorizes no deployment, service restart, promotion or merge.
