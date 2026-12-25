# Journeys MCP acceptance

This is the initial local artifact phase of [#10565](https://github.com/JesusFilm/core/issues/10565), under [#10153](https://github.com/JesusFilm/core/issues/10153). The [canonical cases](https://github.com/JesusFilm/core/issues/10157) and the issue's original acceptance criteria still apply. A3 is absent from that specification. Neither this document nor a passing local command qualifies AWS stage, Claude, ChatGPT web or production.

## Local checks

MCP automated verification is limited to the explicit units in [TESTING.md](TESTING.md).

```sh
pnpm exec nx run-many -t test-unit --projects=mcp-next-steps,api-users,api-journeys,api-gateway,api-media,journeys-admin
```

The former local acceptance collector, suite map, real-database runners and report requirements were removed under #10799. The retained plan and verify-stage commands validate declarations and operator-supplied evidence offline. They do not launch participants or qualify a candidate.

Perform the applicable local behavior, authorization, database, startup/image and rollback checks using controlled synthetic state and existing operational commands. Record participants, source revision, configuration and observed results. Missing setup leaves a check pending. Unit success cannot clear these checks or the later AWS and real-client gates.

## Pin a candidate and create its pending ledger

After all required feature changes are assembled and deployed to AWS stage through #10583's approved route, populate the actual manifest described in [OPERATIONS.md](OPERATIONS.md). Include every backend image digest, source/app revision, database migration set, origin, Firebase project and operational/storage configuration. The committed example is synthetic and is never deployment evidence.

```sh
pnpm exec tsx tools/scripts/mcp-acceptance.mjs plan "$MCP_CANDIDATE_MANIFEST" /tmp/phoebe-issue-10565/stage-evidence
```

The output `plan.json` contains every executable tool/command and nested starter/action variant, four outcomes per registry row, all canonical cases, both named client workflows, browser checks and operational checks. `ledger.json` starts with no records. Freeze `notBefore` at the start of complete-candidate acceptance. Do not move it backward to reuse subset evidence. A client fix, new participant or redeployment changes the manifest fingerprint and requires a new plan. Preserve the failed run and link its retest in redacted evidence. Repeat affected checks and obtain complete current-candidate evidence before final review.

Before qualifying the candidate, reconcile this generated inventory with the [complete command contract](https://github.com/JesusFilm/core/blob/61e9f84821c4e4a08f2c29fc495b07fda17aa78c/docs/brainstorms/2026-11-12-journeys-mcp-update-contract.md), [mounted editor inventory](https://github.com/JesusFilm/core/blob/61e9f84821c4e4a08f2c29fc495b07fda17aa78c/docs/brainstorms/2026-11-12-journeys-mcp-editor-inventory.md) and current formal specification. Record semantic mappings where proposed names changed, such as source discovery through `journey_media_search` and `journey_read` with `form_destinations`. Missing agreed controls block qualification even if every currently executable row passes. The generator cannot infer an operation missing from its source schemas.

Registry outcomes are accepted, denied, interrupted and replayed. For read-only rows, interruption/replay mean cancel/lose the response and repeat the same authorized read without leaking data or changing content; they do not invent write receipts. For aggregate saves, record each exercised typed command and nested variant. A schema inventory is not proof that an owning handler ran. Review the actual manual observations and unit test IDs associated with each claim.

## Synthetic stage setup

Prepare these through normal Admin or an approved isolated test fixture, never a new MCP create/adopt tool. Give records recognizable synthetic titles and redacted aliases in evidence.

| Alias          | Required state                                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team A, Team B | Independent teams with a manager, member/editor and stranger; no real customer data                                                                                                                        |
| Draft A        | Ordinary never-published draft in Team A; start, answer and default Steps; Yes points to an existing video Step, No to the default branch; extra text, style, IDs, routes and an existing Host to preserve |
| Draft B        | Ordinary draft in Team B; editing user can edit it, first client grant excludes it                                                                                                                         |
| Published P    | Ordinary published journey; authorized reads only and no MCP save/history attachment                                                                                                                       |
| Website W      | Private website draft with Card slugs and the same two preview branches                                                                                                                                    |
| Media          | Ready shared and personal unattached image/video assets, pending/failed assets, owned/foreign IDs and synthetic files at the exact byte limits and one byte over                                           |
| Integration    | Existing permitted form destination plus a foreign destination; no visitor records, secrets or outbound sync                                                                                               |
| Accounts       | User with edit rights to A/B; independent manager with Manage but no journey-only role; journey-only Editor; stranger; second user with independent grants and quotas                                      |
| Connections    | Claude edit grant for A; ChatGPT independently selected grant; first-party View only on an Admin editor; controlled short-lived/renewable connections and wrong-client/account attempts                    |

For normal-browser preview, use approved synthetic Manager, Editor and stranger identities with the compatible Admin, gateway, Journeys and viewer services. Follow the manual procedure in [GRANTED_READS.md](GRANTED_READS.md#local-verification). Inspect branch playback, suppression of visitor events and external effects, denial of warmed page/serialized data to other identities, website routes, Editor publication denial and normal Manager publication. Record saved identifiers and delayed edit/history/attachment rejection after publication. Disable credential-bearing traces, videos and screenshots. Final AWS preview/publication remains required here.

Record the baseline graph/IDs and Admin revision before edits. Do not publish A or revoke its connection until prior scenarios have finished; use fresh synthetic drafts/connections where a case permanently retires authority. Never recreate retired namespaces to reset limits, history or accepted keys.

## Real Claude and ChatGPT conversations

Run separately in the actual Claude web product and ChatGPT web product with their supported custom-MCP connection route. Use the creator's available subscription and record the actual plan/capability and observed settings; do not assume a tier, menu name or registration mode. API, SDK, Inspector and Codex sessions do not count. Record date, redacted account/client/connection/conversation aliases, product build or explicitly observed version identifier, browser/platform, actual Node/SDK versions, negotiated protocol and registration mode. Retain a redacted discovery response and correlate it to deployed digests. If the product exposes no build identifier, record the observable release identifier and limitation for reviewer disposition rather than inventing one.

Use a new conversation for each major run and one fresh chat on the same connection for history. In at least one full workflow, disable optional prompts/resources and invoke only ordinary tools using their descriptions. Record that setting as `toolsOnly: true`. Both clients must complete these instructions and the required scenarios below:

1. Sign in through the deployed issuer. Inspect consent with one week preselected, all four durations of one day, one week, one month and one year, selected journeys/mode and server-derived expiry. Approve only A. List journeys and read its current structure, dependencies and revision. Try B by ID/slug/nested reference and retain the denial.
2. Ask: "In existing draft A, replace the heading with 'Synthetic branch review'. Add a two-answer poll and connect Yes to the existing video Step. Preserve No, other content, routes and Host. Read first and keep the requested gesture atomic." Compare Admin IDs/routes/fields and receipts. Exercise the rest of the planned registry rows through named synthetic scenarios, retaining actual tool calls/results.
3. Read, edit the same target through Admin, then ask the client to save its stale instruction. Observe conflict and no write. Refresh and apply still-clear intent while preserving unrelated human work. Lose a response through the controlled fault route, retry the exact key/payload and prove one effect. Do not ask the model to fabricate a historical key or assume its summary is the durable receipt.
4. Start a fresh chat on the same connection. Read retained history and undo/redo with stable IDs. Commit six batches, inspect the shared five-entry capacity and replay the pruned key. Perform View only, journey removal/re-addition, renewal and disconnect/Pending cases using personal Connected agents and the controlled boundaries below.
5. Ask for ordinary text/layout improvements, select an existing image, then ask for an image-generation suggestion without accepting it. Inspect provider/job counters after each and prove zero new generation. Then explicitly request generation; retrieve the same job and separately authorize attachment with a fresh revision. Record instruction following separately from deterministic server denials. A model-supplied intent flag is not evidence of the user's request.
6. Start one synthetic image upload and one MP4/MOV video upload with a matching file manifest for each. Allocate through the shared Admin Media GraphQL operations via Gateway, then transfer directly to the returned Cloudflare Images or Mux URL. Keep capability URLs out of chat and logs. Poll journey_media_status with the allocation's jobId and mediaKind as kind until provider-confirmed readiness. Failed, rejected or unfinished transfers must not attach. Check wrong user, wrong journey, foreign asset, reduced/View-only/expired/disconnected origin authority and intervening Admin edits before a separate current-revision journey_edit attachment. Confirm persistence after reload, private preview and ordinary Firebase-authenticated Admin uploads. Use provider transfer retry/expiry behavior; do not open a browser upload fallback or use file-upload job bind/resume/cancel. Generation retains its separate prompt-only start, status and cancellation checks. Record branch observations under #11177 and fresh staging observations under #10947.
7. Open the returned adminLink in a normal authorized browser and use the editor Preview action to follow both branches. Verify no visitor/integration/external effects. A human Manager publishes; a journey-only Editor fails. Verify published MCP edits preserve publication state and continue to require current edit rights.
8. Exercise fixed expiry and renewal through the deployed auth route with approved controlled fixtures. Retain old credentials, test both sides of final acceptance, obtain a new server-derived expiry from final approval, and prove no grant expansion, reset of retention/usage, replay duplication or automatic job restart. Repeat the history-retention cutoff just before, at and after 30 days. The production expiry path must remain unchanged.

For every failure record the expected/actual outcome, test ID, owning issue, deployed digest, sanitized receipt/job/task IDs, failure evidence and eventual retest. Compatibility fixes belong to the owning implementation ticket. Merge through the feature queue, redeploy the complete candidate and repeat affected checks in both actual clients.

## Canonical case checklist

Use the full wording on #10157 and #10565 as the assertions. This index identifies the observation to retain; it does not replace those requirements.

| Case | Required evidence                                                                                                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A0   | Discovery and direct/nested/history denials for every excluded operation, including whole journey/template, Host, access, analytics/export/sync, sharing/domain and Publish                                                                                                            |
| A1   | Current Admin rights AND active operation/resource grant at each owner; A/B, View only, selected access changes, owner-only expansion, immediate reduction, unchanged expiry, Pending fences, independent client and wrong audience                                                    |
| A2   | Signed-out/stranger/public-URL denials across lists, IDs, slugs, nested assets, jobs/results/history and warmed preview/page caches; ready public-media delivery preserved                                                                                                             |
| A4   | Interrupt before commit with no partial state; lose committed response and exact replay once; changed payload and revoked replay denied                                                                                                                                                |
| A5   | Every planned registry row/outcome and complete branch workflow; fields/IDs/routes preserved; source readiness, failure, feature gates and no duplicate attachment                                                                                                                     |
| A6   | Explicit replacement of previously human-authored values after a read succeeds                                                                                                                                                                                                         |
| A7   | Intervening human edit rejects stale save; refresh preserves unrelated work; seven action variants and shared-reference conflicts                                                                                                                                                      |
| A8   | Both private branches, serialized pages/cache protection, zero external effects, Manage-only human Publish, Editor denial and post-publication commit rejection                                                                                                                        |
| A9   | Both actual products, one tool-only workflow, connection consent/management, View only, approved expansion, reduction/Pending, direct image/video transfer, readiness, separate attachment and Admin handoff                                                                           |
| A10  | Fresh-chat stable history, five entries across undo/redo, per-connection/journey isolation, redo invalidation, pruned-key replay, disconnect drain then retryable purge with no late inverse                                                                                           |
| A11  | Host CRUD/assignment and hidden inputs denied; newer human Host state preserved by ordinary undo                                                                                                                                                                                       |
| A12  | Delete-only preserves/reports incoming routes; suggestions do not write; requested repair, combined gesture, replay/undo/conflicts and invalid new destinations                                                                                                                        |
| A13  | Both clients' unaccepted suggestion and ordinary edits start no generation; explicit request succeeds; foreign/View-only/revoked attempts fail before provider work                                                                                                                    |
| A14  | All consent durations, final-approval expiry, old credentials, exact deadline after locks, accepted-before-expiry completion, fresh output/attachment checks, renewal and 30-day history cutoff                                                                                        |
| A15  | One active generation and ten new dispatches per user/rolling day across clients/replicas; replay versus failed/uncertain/pre-dispatch accounting; no reconnect/renewal reset                                                                                                          |
| A16  | Ordinary Admin declared file validation and provider restrictions, accurately distinguished from server byte enforcement; required matching image/video manifests; shared allocation, direct provider transfer, confirmed readiness and separate attachment; separate generation limit |
| A17  | All audit stores/copies contain no content/prompt/file/credential/raw-error sentinels; occurrence-based 90-day expiry and interrupted cleanup                                                                                                                                          |
| A18  | Completed-result 30-day cutoff, authorized result-expired retry without effect, changed-payload denial, permanent duplicate markers/retired namespaces, unfinished-job recovery                                                                                                        |
| A19  | Retained successful assets; provider expiry and client cancellation without claiming immediate capability revocation; interrupted/retried same-job transfers, unknown outcomes, no duplicate allocation or false readiness; safe legacy cutover with no file deletion/replay           |
| A20  | Role loss denies cached/queued work; restoration works only inside original active grant with no retention reset or restart                                                                                                                                                            |
| A21  | Existing account deletion preserves journey/team outcomes, other users and all image/video assets; permanently retires MCP authority and retries private cleanup without reviving namespaces                                                                                           |

## Cross-service races and operations

Run all combinations of issuer/gateway/MCP/owning participants paused after admission, after final authorization, before commit and after provider handoff against disconnect, access reduction, role removal and fixed expiry. Retain owner receipts and positive fences. A missing response, expired lease, dead socket or timeout never proves an executor stopped.

Retain separate results for all nine [resolved connection cases](https://github.com/JesusFilm/core/issues/10566#issuecomment-6808338906):

1. Old ACL snapshots cannot accept after a completed reduction and gate close/reopen.
2. Withdrawal before final acceptance denies admitted edits and queued media without effects.
3. Withdrawal after acceptance stays Pending until the accepted save settles or is positively fenced, then disconnect purges every late inverse.
4. Cross-store crashes after gate close, owning commit or before coordinator completion recover from durable IDs without repeating work or reopening stale authority.
5. Queued provider work is denied after withdrawal; earlier dispatch and uncertain handoff retain honest reconciliation, with fresh attachment/result checks.
6. Buffered private output needs its own final permit; accepted bounded release settles before Complete, and released bytes cannot be recalled.
7. Exact expiry is checked after lock waits on both sides of final acceptance. Earlier accepted work may finish; later protected release and attachment need current authority.
8. Journey removal/re-addition, mode and role changes, expiry/renewal and disconnect have distinct history outcomes without resetting capacity, timers or quotas.
9. Identity and management cover wrong owner, team-manager-only access, forged/stale expansion, renewal during withdrawal, deleted/recreated accounts, identity outage and external Firebase revocation.

Cover coordinator/owner outage, positive executor fencing and cooperative versus out-of-band permission changes. Pending remains until accepted participants settle or are positively fenced; no claim can recall released bytes or public-media files.

Follow [OPERATIONS.md](OPERATIONS.md) for two replicas, replacement, independent write/effect disable, key/grant rotation, actual alert delivery and previous-digest rollback. Include assembled Admin/identity/gateway/owners/media versions, live provider recovery, limits, all retention sinks and accountable service owners. Earlier subset evidence cannot certify a new participant. Name the release owner and independent reviewer, restricted initial cohort, measured rollback triggers and incident contacts in the redacted operations artifact before any production-cohort approval. This tool does not deploy, reopen gates or promote environments.

## Evidence records and review

Add `passed` records to `ledger.json` only after observing the required result. Each record has unique `id`, exact `checkIds` from the plan, expected `participant`, `environment: stage`, candidate `sourceCommit`, `releaseDigest`, `registryDigest`, UTC `startedAt`/`finishedAt`, zero failed/skipped/pending counts, operator and independent reviewer aliases, `controlledParticipants: []`, declared boundary `fixtures` and nonempty artifact references. Approved clock, provider-failure, synthetic-file and pause-hook fixtures may exercise real deployed participants; record them in `fixtures`. Replacing a required service or named client with a controlled participant cannot qualify stage. Actual client records additionally require the `client` fields specified in `src/acceptance.ts`. Stage evidence with controlled substitutes cannot satisfy the gate. Keep local results separate.

Each artifact reference contains `path` relative to the ledger directory and the SHA-256 of its actual redacted bytes. Accepted extensions are `.json`, `.md`, `.txt` and `.xml`. Include transcripts, browser/full-stack reports, deployed-version observations, operational results and limitations. Remove tokens, cookie/header dumps, signed upload URLs, raw exceptions and real user content before hashing. Retain only redacted aliases and necessary synthetic content. Store the evidence bundle in the approved private evidence location and link its dated index in the PR; hashes bind files but do not establish their truth or author identity.

```sh
pnpm exec tsx tools/scripts/mcp-acceptance.mjs verify-stage /tmp/phoebe-issue-10565/stage-evidence/ledger.json "$MCP_CANDIDATE_MANIFEST"
```

The validator rejects missing, skipped, stale, wrong-environment/participant/deployment/registry evidence, unsupported protocol declarations, missing client facts, missing tool-only runs, duplicate IDs, missing/changed artifacts and directory escapes. `evidence-ready-for-review` means structurally complete declarations and matching files. It always reports `productionApproved: false`. A human reviewer must inspect transcript contents, named real participants, deployment observations, underlying test assertions, limitations and incident ownership. Self-attestation or a forged JSON record is not release proof. Final environment/release approval follows normal review, outside this command.

## Deferred feature checks

Issue #10750 adds these unexecuted checks for release owner #10565. Local
OAuth/MCP/gateway/Journeys tests use issue-specific PostgreSQL databases and
controlled Firebase and LaunchDarkly adapters. They do not establish deployed
provider, AWS or actual-client acceptance.

- [ ] With two approved actors and live targeting, verify filtered discovery and
      journey/history capabilities after refresh and reconnect without OAuth
      reauthorization solely for a flag change.
- [ ] Through the deployed gateway, qualify enabled-chat Step/Card descendants,
      same-batch copies, deletion/restoration and undo/redo after loss of access.
      Verify disabled copies and unrelated edits preserve both legacy settings.
- [ ] Change targeting between planning and final authorization. Verify atomic
      denial, actionable refresh guidance, unavailable-provider denial, replay
      recovery and non-enumerating failures after permission/grant reduction.
- [ ] Run the chat cases in actual Claude and ChatGPT conversations and regress
      ordinary Admin/GraphQL edits and public viewer chat independently. No
      production flag changes or environment promotion are authorized here.

Issue #10752 adds the following unexecuted deployed checks to this release ledger.
Local controlled-adapter tests do not satisfy them.

- [ ] Provision and verify the environment's MCP SDK key and trusted Firebase
      identity. Confirm current Admin-equivalent targeting for two approved actors,
      then refresh discovery and capabilities after a controlled flag change.
- [ ] Start the deployed Journeys participant without a LaunchDarkly key and run
      permitted reads, unrestricted edits, gated chat/tracking/website saves and
      history through the actual gateway. Qualify live provider outage/recovery.
- [ ] Verify private ingress, compatible rolling replacement, incompatible
      version denial, decision expiry, cancellation, exact replay and joint rollback
      using the recorded image digests. Reduce permission before projected output
      release and confirm no journey data escapes.
- [ ] Run normal Admin, public chat and Media regressions and the real Claude and
      ChatGPT discovery/edit/history flows on the assembled candidate. Complete the
      additional coverage in #10750 and #10751 before final #10565 qualification.
- [ ] Qualify #10751 on the deployed candidate with two differently targeted
      actors and actual Claude/ChatGPT connections. Check refreshed tracking
      discovery, View only, all five tracking fields, copied descendants and
      same-batch sources, deletion/restoration, undo/redo after flag loss, provider
      outage, final-decision reduction, atomic rejection and exact replay. Confirm
      ordinary Admin template editing, visitor tracking and analytics regressions.
      Local PostgreSQL tests with controlled identity, catalog and flag adapters
      do not establish these live-provider or human acceptance results.

Issue #10763 adds the human-controlled setting foundation. Its stored On value
does not negotiate dynamic access or broaden existing fixed grants. #10764 owns
fresh dynamic consent and reads, #10765 connection management and renewal,
#10766 draft edits and history, #10767 published edits and public delivery, and
#10768 media. Consumers must reject unsupported policy versions until their
respective implementations land.

- [ ] In normal Admin with approved Firebase identities, verify the translated,
      keyboard-accessible Allow AI editing control with two editor sessions,
      denied identities, stale revisions, unavailable authority and Pending
      recovery. Local component tests and controlled identity adapters do not
      establish browser/provider acceptance.
- [ ] On the assembled candidate, race disable/re-enable with transfer, ACL loss,
      publication and accepted work across replicas. Confirm that old generations
      cannot release protected output after reopening, and that elapsed time or a
      missing participant response never clears Pending. Qualify PostgreSQL 16
      migration/defaults and host-built image startup on the approved host.
- [ ] With fresh explicit dynamic approvals in real Claude and ChatGPT, verify
      current eligibility, View only, live published changes and media attachment
      only after the corresponding slices land. Check ordinary Admin and public
      playback independently, including that disabling never unpublishes.

Issue #10764 adds dynamic consent and private discovery/reads. Local
synthetic SDK and database observations do not clear the following checks.

- [ ] Qualify normal Admin/browser/Firebase consent with zero eligible journeys,
      future team inclusion, translated copy, exact expiry and editor Preview.
- [ ] Qualify PostgreSQL 16, compatible image startup and rolling replacement,
      multi-replica ACL/setting/transfer/retirement/expiry/disconnect races,
      final output fencing and rollback. Local observations used PostgreSQL 13.23.
- [ ] Exercise real Claude/ChatGPT discovery, pagination restart and View only
      after feature incorporation. Confirm the existing SDK denied-write
      envelope/output-schema incompatibility before real-client qualification.
- [ ] Keep dynamic content/history/media writes denied until #10766–#10768
      implement and negotiate them. Dynamic connection management/renewal belongs
      to #10765. Check independent surviving rights and restored eligibility on
      the assembled candidate, plus ordinary Admin/public playback regressions.

Every stage and real-client check in the generated plan remains unexecuted in the initial source phase. This includes #10583 AWS setup/deployment; actual IAM/ingress/digests; live providers; complete-registry deployed full-stack tests; normal-browser editor Preview and human Publish; actual Claude/ChatGPT sign-in, consent, compatibility, tools-only conversation, history, upload, generation, expiry/renewal and conflict recovery; multi-replica races, operational alert delivery, rotation, limits, retention and digest rollback. Client fixes require feature incorporation, stage redeployment and affected retests. No stage/main/production promotion, production-cohort enablement or release approval is claimed. The supervising chat owns the deferred ledger on #10153 and feature merge; implementation agents never merge or close this gate on local results alone.
