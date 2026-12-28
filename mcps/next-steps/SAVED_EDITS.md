# Saved draft edits

Saved-operation receipts include `adminLink` for the ordinary journey editor.
Share this link for review; the author can open Preview from the editor to play
the current saved content. Publication remains a human action in Admin.

## Investigating an unconfirmed save

An HTTP 500 does not establish whether an edit, undo or redo committed. Output
authorization can fail after the owner returns a committed receipt. Preserve the
exact request and idempotency key privately, fresh-read the revision and affected
layout, then replay that same request, including its original expected revision.
A retained receipt returns the original committed revision without another save.
Current authorization still gates receipt release.

The runtime emits `mcp_content_write` events with `executorId`, operation, stage,
expected revision and outcome. `owner` events distinguish `receipt_received`,
`rejected` and `unconfirmed`. `output` events distinguish `released` and
`withheld`. A received receipt adds `committedRevision`; it does not prove the
client received it. Correlate these events with `mcp_output_executor_started`
and `request_failed` using `executorId`. Logs omit credentials, request bodies,
idempotency keys, Journey IDs and provider data. Keep request payloads out of
shared evidence; record only the stage, correlation identifier, revisions and
outcome.

Issue #11326 adds a controlled full-layout regression to `mcpEdits.spec.ts`.
It covers all supported content creations, separate internal/Mux/YouTube video
Cards, uploaded and Unsplash images, adjacent text/Step duplication, history,
undo, redo, controlled-store readback and exact replay. Controls reverse Media response
ordering, fail before commit, lose the response after commit and retain the
smaller two-image layout. Separate `mcpMediaClient.spec.ts` units check that
copy and redo resolve the affected image sources, exclude unrelated video Cards
and accept either response order. `runtimeDecisions.spec.ts` demonstrates
HTTP 500 after a committed redo receipt when output authorization fails, for
protocols 2025-11-25 and 2026-07-28. These use controlled dependencies and do not
identify the cause or committed state of the original promotion smoke failure.
The coordinator still owns exact-pair Local CI and the full #11177 smoke with
real participants and captured request/replay evidence.

The regression found that copying a Step after duplicating one of its children
in the same batch could copy a pending, null sibling order. That child was hidden
in the copied Step and remained hidden after redo. Structural planning now
propagates the placed child order into copies before recording history. This
content defect does not establish the cause of the reported HTTP 500.

## Journey metadata, appearance and menus

`appearanceCommandRegistry` in `libs/yoga/src/mcp/appearanceContract.ts` registers
every enabled command below and extends the shared `commandRegistry`. Each row
records its mounted controls, schema, owner, role/grant/feature checks, source
checks, complete write set, effects, inverse, fixtures and automated/deferred
evidence. The appearance contract suite requires all ten entries.

Language changes resolve the exact target ID through the existing trusted gateway
catalog client before acceptance, outside owning locks. The locked write must
match that validated target. Unknown IDs and catalog failures leave content,
revision and history unchanged. Undo/redo validates the restored language, while
exact replay returns its retained receipt without another catalog lookup.

Issue #10561 extends `journey_edit` with the following mounted controls. All use
the existing Admin rights, edit grant, ordinary-draft, revision, exact-replay and
private-output checks. Undo and redo recheck current rights and feature gates.

Issue #10751 completes tracking enforcement through #10752's authenticated actor
decisions. API MCP evaluates current `editJourneyTrackingMetrics` targeting for
discovery, reads and final authorization. View-only connections cannot advertise
tracking editing, and journey commands remain bounded by owner capabilities.
Unavailable history actions also report `eligible: false`. Denials retain the
non-enumerating error code and suggest refreshing tools and journey capabilities.

Journeys classifies the actual created or restored state, including labelled
descendants copied earlier in the same batch. Setting, replacing and clearing
labels on existing Card, Button, RadioOption and Video blocks requires the flag;
Video end labels use the same decision. Deleting labelled content stays available,
but undoing deletion or redoing a copy requires current authorization to restore
its labels. Sparse edits preserve existing labels. Default/null block creation and
its history remain available without tracking editing. Exact completed retries
retain current result-access checks and never repeat a write or consult the flag
to approve the original operation again. Ordinary Admin writes, including template
editing, public tracking and analytics behavior are unchanged.

| Command                                                    | Owned fields and behavior                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `journey_details_set`                                      | Required nonempty title, nullable description and language ID. Omitted fields are retained.                                                                                                                                                                                                                                                      |
| `journey_social_set`                                       | Social title and description, bounded to 49 and 179 characters. Empty text clears them.                                                                                                                                                                                                                                                          |
| `journey_fonts_set`                                        | Header/body/label choices from the corresponding Admin font catalogs. Creates an owned theme when absent; otherwise patches only requested fonts.                                                                                                                                                                                                |
| `journey_appearance_set`                                   | Website mode under `websiteMode`, nullable display title, website menu icon, and flow-mode share/like/dislike reaction switches. Null display title restores the social-title fallback; empty text hides it.                                                                                                                                     |
| `menu_create`                                              | In website mode under `websiteMode`, creates one Step, one dark/base Card, heading, subheading and three actionless Buttons. Returns all seven IDs and sets the journey menu reference. The batch key supports 32 characters; descendant receipt keys use `.card`, `.heading`, `.subheading` and `.button1`, `.button2` and `.button3` suffixes. |
| `menu_remove`                                              | Resolves the current owned menu, soft-deletes its complete subtree, clears its reference and reports surviving inbound links.                                                                                                                                                                                                                    |
| `chat_button_add`, `chat_button_set`, `chat_button_remove` | Owned platform/link rows, at most two. Uses the mounted platform enum, nullable clears and safe HTTP/email/phone/SMS link normalization. Template customization is preserved and cannot be set.                                                                                                                                                  |
| `tracking_set`                                             | Card, Button, RadioOption and inline Video event labels under `editJourneyTrackingMetrics`; Video also supports an end label. Explicit null clears a label.                                                                                                                                                                                      |

`card_slug_set` writes the owning Step's website slug, with current website
eligibility and journey-scoped uniqueness. `media_slot_set` and `media_slot_clear`
reuse #10559's owned logo/social-image participants. `card_chat_set` remains owned
by Card presentation under `aiChatEditor`. Card starters belong to #10555.

The font catalogs come from `libs/shared/ui/src/libs/fontFamilies/fontFamilies.ts`.
The menu recipe follows Admin's `MenuActionButton`. Generic Journey palettes,
visibility fields without mounted writers, creator/template/lifecycle settings,
Host profiles and assignments, public slugs/domains, sharing administration,
analytics, visitor data and integration credentials remain excluded. The share
reaction configures player presentation only.

History stores affected journey fields and owned theme/chat rows. It restores the
same IDs, checks complete rows before entity removal, and preserves later changes
to unrelated fields. A child-write failure rolls the gesture, revision, receipt,
history and effect record back together. Successful library assets are retained.

MCP automated checks are unit-only under #10799. See [the unit command contract](TESTING.md). Required local behavior, authorization, database, startup/image and rollback observations remain manual checks. Record unexecuted checks as pending; unit results do not qualify those behaviors.

Manually check #10751 tracking changes with synthetic identities, catalog/provider adapters and controlled faults.

Record the observed state and pending checks using [TESTING.md](TESTING.md).

Record each checked participant and observed state with the source revision.

## Mounted content and presentation

Issue #10556 extends the same owning participant, replay namespace and persistent
history service with these closed commands:

| Command           | Mounted controls                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typography_set`  | Plain multiline content, h1–h6/body1/body2/caption, left/center/right and hex RGB color.                                                                                            |
| `button_set`      | Label, text/contained/outlined, small/medium/large, primary/secondary/error and left/center/right/justify.                                                                          |
| `button_icon_set` | An owned start/end slot, mounted icon name or null and inherit/primary/secondary/error color. Missing children are created internally.                                              |
| `spacer_set`      | Integer spacing 20–400 in increments of ten.                                                                                                                                        |
| `card_set`        | Fullscreen layout, nullable hex RGB/RGBA background, nullable integer blur 0–25 and nullable light/dark theme. Selecting a theme writes base; clearing it clears both theme fields. |
| `card_chat_set`   | Explicit enabled/collapse under the current `aiChatEditor` gate. Writes showAssistant and the inverse of collapse to expandChatByDefault.                                           |
| `block_add`       | Complete Typography, Button or Spacer in an existing Card, with explicit before/after/end placement.                                                                                |

Typography variants use the existing journey header/body fonts. The mounted font
editor changes the journey theme, so catalog font selection and owned theme
creation remain with journey appearance. There is no per-block font URL or font
family setter. Media selection, cover replacement, image/video zoom and focal
controls remain with the media owner. Existing media and Host fields survive
presentation changes. Expanded layout rejects Cards containing Video, including
when an inverse would restore that layout. Hidden Icon sizes/colors and deprecated
icon choices remain unchanged unless a mounted field is deliberately replaced.

Each creation supplies a unique lowercase key, up to 32 letters/digits/underscores,
and the server returns its ID in idMap. Button creation also returns
`key.startIcon` and `key.endIcon`. A later command in the batch can use `$key` as
its blockId or placement anchor. Repeated insertions after the same anchor keep
their declared order. At most 200 distinct changed/new blocks are accepted per batch,
including required children and sibling order changes. Oversize expansion rejects
before acceptance. The shared decoded-input and command limits still apply.

Each explicit persisted field can be requested only once in a batch, including a
no-op value and references through a local key or owned Icon slot. Disjoint fields
on one block remain valid. Creation claims its explicitly supplied fields; omitted
server defaults and derived sibling placement do not count as duplicate requests.
New duplicate saves reject before acceptance without content, revision, history,
receipt, audit or effect changes. Retained legacy sequential inverse descriptors
remain safely reversible; they cannot enable a new duplicate request.

Buttons always create both owned Icons and their references in the same
transaction. The first Button on a Card with TextResponse or Multiselect and no
submit control derives the submit role; subsequent Buttons are ordinary.
Standalone content duplication clears submit, while whole-Step duplication keeps
the original role. No independent submitEnabled setter is exposed. Structural
duplicate commands remain owned by the structure slice.

Sparse inverses restore only changed mounted fields and required slot references.
Unknown settings and later unrelated fields, tracking, Host and routes survive.
Creation history records the server-created group and soft-deletes/restores the
same IDs. Later changes to a created child, new descendants, new actions or outside
references conflict atomically instead of being erased. Chat edits and their
inverses require the current flag; the owning participant rechecks it immediately
before acceptance. Firebase identity/flag initialization occurs before the owning
content transaction, and the final check reads the SDK's current local flag state.

The first response returns the persisted receipt. This matters because PostgreSQL
JSONB orders idMap keys differently from insertion order; initial delivery and
replay must hash the same private result before release.

See [TESTING.md](TESTING.md) for unit commands and required manual observations.

Deploy compatible shared command contracts, MCP and Journeys participants with
edits disabled, then enable after their automated checks pass. Older binaries
cannot restore the new descriptors; drain or positively fence accepted work and
keep new edit admission off before any binary rollback. Preserve retained history,
receipts and replay markers.

Implements #10553 under PRD #10157. This extends the existing signed data relay
through MCP, api-users, Hive gateway and api-journeys. It adds `journey_edit` and
`journey_operation_get`. The first command is `typography_set` on an existing
Typography block in an ordinary draft. Its optional fields are plain `content`,
whole-block `variant`, `align` and hex RGB `color`. Empty text is valid. Unknown
fields, arbitrary settings, Host fields, raw GraphQL and unregistered commands are
rejected. A batch cannot supply the same field on the same block twice, even
when one assignment is a no-op. Disjoint fields on one block are allowed.
Existing IDs, legacy fields and unrelated settings survive.

Apply the generated Journeys migration and the existing shared-revision migration
before enabling `MCP_EDITS_ENABLED=true` in api-journeys. The setting defaults to
false. Keep the distinct service credentials and restricted network paths in
[GRANTED_READS.md](GRANTED_READS.md). Tokens require `journeys:edit` plus the current
connection's edit mode for edits. Historical lookup still requires current
read authority. Disabling new edits must not discard accepted-key evidence or
prevent authorized recovery of a committed result.

## Save, replay and recovery

The shared executable registry in `libs/yoga/src/mcp/editContract.ts` defines input,
validation, the actual patch, inverse fields and fixtures. Later capabilities must
extend that registry with their own owning checks, dependencies, effects and tests.
They cannot bypass the atomic save by forwarding independent GraphQL mutations.

Gate capture precedes authoritative rights reads. The owning participant checks
current ACLs, then obtains final acceptance from the coordinator before opening
the content transaction. Acceptance checks the current grant, gate generations,
Firebase eligibility and database clock. The content transaction locks its durable
execution record, the connection's operation namespace and the journey, then
rechecks the execution fence, namespace, current ACLs, ordinary-draft state and
expected shared revision. A competing Admin save or publication during the HTTP
round trip can complete; the later local checks reject a stale or published edit.
Recovery can fence an accepted executor before it obtains its local lock. Supported
permission changes close admissions and drain accepted work before their owning
mutation. No content transaction waits for coordinator HTTP, and no coordinator
transaction waits for an owning database or a provider.

Content, shared revision, operation marker, historical receipt, inverse and durable
effect record commit in one owning transaction. Provider calls do not belong in
that transaction. Typography has no provider dispatch or attachment. Its effect
record states that the local content change was recorded; it does not claim an
external effect occurred or can be reversed. Future media commands must provide
their own dispatch/attachment participants and provider reconciliation evidence.

An operation key belongs to the verified user, client and stable logical
connection, and binds the canonical payload, including the journey and expected
revision. Concurrent duplicates serialize against that namespace. Exact retry
returns the original receipt and IDs after fresh authorization. The receipt's
committed revision is historical. Read again to learn the current journey state.
A different payload fails. A stale or rejected new edit saves no content, history
or effect. Never use a new key to escape an uncertain response.

Execution and recovery acquire the same durable owner row lock. Recovery either
observes its committed outcome or records a terminal fence before reporting that
executor stopped. Timeout, missing response, process age and absent receipt are
not settlement evidence. Withdrawal remains Pending while an accepted save can
still commit. A bounded action finally accepted before consent expiry may finish
after it, while subsequent result disclosure needs a new check. Buffered MCP
output uses its own accepted release permit and guarded sender settlement.

## Retention and cleanup

Detailed receipts expire 30 days after the original completion time. Replay and
renewal do not slide that cutoff. Minimal accepted-key/fingerprint records remain
for the logical connection's lifetime, independently of result details and inverse
payloads. An expired or evicted result never becomes another execution.

History retains at most five batches per connection and journey. Its separate
natural-expiry window ends 30 days after consent expiry. Resource removal retains
inaccessible eligible history. Whole disconnect drains accepted work, then purges
reversible payloads. The owner acknowledges the durable disconnect purge only after its cleanup transaction commits. Account retirement removes private results and recovery
payloads after authority closes. The owning cleanup retains a permanent retired
namespace tombstone before deleting accepted-key details. It does not delete saved
journey content or media, affect another user, reopen authority or restart work.

Security audits use the existing identity-owned 90-day expiry, independently of
result and inverse retention. Events contain typed actions, identifiers, timestamp
and outcome. Content, prompts, files, credentials and raw errors are excluded.
Cleanup is retryable; uncertain accepted actions retain their reconciliation state.

## Read pages

Content pages contain at most 100 objects and 512 KiB of serialized structured
output, including metadata and continuation cursor. A page may contain fewer than
100 objects to satisfy the byte limit. A single object exceeding the bound fails
without silently skipping it. Continue with the returned signed cursor. Cursors
bind identity, logical connection and grant version, filters, resource and shared
revision. If content changes, restart after `REVISION_CONFLICT`. Omitted fields
and an incomplete subtree are never a whole-journey replacement document.

## Local checks

Follow [TESTING.md](TESTING.md) for unit checks. Full-path and real-database runners and their coverage gates were removed under #10799.

Manually verify synthetic local edits, replay, expiry, revision conflicts, undo/redo, output release, permission loss and retention across the compatible participants. Apply committed migrations and Auth runtime grants with a migration role to issue-specific databases, then use restricted runtime roles. Verify atomic rollback and neighboring content/IDs/routes before clearing the local branch checks. Record which external adapters are controlled. Keep browser, image/startup and later release checks explicit and pending when unexecuted.

## Persistent undo and redo

Issue #10562 adds `journey_history`, `journey_undo` and `journey_redo` for the
registered Typography family. History belongs to the verified logical connection
and journey, independently of chats, MCP replicas, owner restarts and renewed
grant versions. The list exposes at most five safe labels and stable entry/operation
IDs, the current revision and the next entry in each direction. It never exposes
inverse payloads. View only can list eligible entries but cannot move the cursor.
Published journeys cannot use history tools.

Undo/redo inputs contain only journeyId, expectedRevision, entryId and an
idempotencyKey. Reuse the exact payload after an uncertain response, including the
original revision. Accepted keys share the edit namespace and bind the tool name
for history actions, so undo cannot become redo under the same key. Fresh authority
is required even for replay and for buffered private results. Rejected actions
consume no key or capacity. Result expiry never authorizes another transition.

One saved batch is one entry. Undo reverses its command order; redo applies the
forward order, with projected state for repeated targets. The owning transaction
checks every recorded affected field and the same live Card/Step IDs before any
write. A refreshed inverse preserves unrelated text, settings, layout, Host and
route work. A changed affected field or required parent returns HISTORY_CONFLICT.
Missing, expired, evicted or unsupported inverse descriptors return
HISTORY_UNAVAILABLE. No old operation is rerun to reconstruct history.

The cursor, content, shared revision, receipt, local effect and minimal owning audit
commit together. New successful saves delete the redo tail and evict the oldest
payload beyond five entries. Replay and rejected/rolled-back saves leave it alone.
No-op saves accept their key and clear redo, but add no inverse or provider effect.
McpEditAudit retains operation IDs and typed action names for 90 days, independently
of 30-day detailed results and the history stack. Inverse eviction never deletes
accepted-key markers. Audit expiry never moves the cursor.

Existing connection history generations implement the exact post-consent 30-day
renewal cutoff. Eligible early or late renewal keeps the generation; renewal at or
after the cutoff advances it. Listing/restoration filter by that generation,
without using the inverse row's original deadline as a new timer. Resource removal,
View only and role loss preserve inaccessible entries; restoring access requires
current rights and an explicitly covering active grant. Whole disconnect closes
access, drains accepted participants, then requests and acknowledges payload purge.
The namespace lock and permanent retirement prevent a final accepted inverse from
reappearing. Account retirement cleans private history/results through the existing
lifecycle; these participants never delete content or image/video assets.

Apply both additive #10562 migrations before deploying the new owner binary.
Deploy compatible command-contract participants together and leave
MCP_EDITS_ENABLED=false until migrations and authority/gateway/owner/MCP are ready.
Descriptors from an older binary without recorded parent IDs are explicitly
unavailable rather than guessing structural history. Rollback must stop new
admission, drain/fence accepted actions and retain schema/replay markers. Never
resume an older writer against a stack that contains undone entries.

Manually verify persistent history, replay and conflict handling on issue-specific local state.

Record the observed state and pending checks using [TESTING.md](TESTING.md).

See [TESTING.md](TESTING.md) for unit commands and required manual observations.

## Steps, structure and navigation

Issue #10557 adds the owning structural participant. The strict schemas and
command metadata live in `libs/yoga/src/mcp/structureContract.ts`; the owner plans
the whole batch before acceptance in `mcpStructure.ts`. These commands share the
same authority, ordinary-draft, revision, replay, history and private-output gates
as Typography edits. Structural history checks recorded affected state and current
dependencies before restoring anything.

Supported content and presentation commands can accompany structural commands
in one save. For example, relabel a Button and change its action destination in
the same batch. The owner projects every command before acceptance and commits
one revision, receipt and reversible history entry. Local references, overlap
checks, current feature gates and the combined 200-object limit apply to the
whole batch. Undo and redo preserve later unrelated presentation and settings.

| Command                                                          | Saved gesture                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `step_add`                                                       | One Step, its Card and ordered typed content, with required Button icons         |
| `block_add`                                                      | Typography, Button, Spacer or empty Image/Video inside an owned Card             |
| `step_duplicate`, `block_duplicate`                              | Copy descendants with new owned IDs and complete reference mapping               |
| `step_remove`, `block_remove`                                    | Soft-delete the requested subtree and record its inverse                         |
| `steps_reorder`, `content_reorder`                               | Validate and order the complete live sibling set; Step order determines start    |
| `step_default_set`, `action_set`                                 | Set a continuation or action, including sole navigation Button default inference |
| `step_position_set`, `social_position_set`, `graph_auto_arrange` | Persist graph coordinates, using Admin layout behavior for arrangement           |
| `card_slug_set`                                                  | Normalize or clear a Step's website Card slug and enforce uniqueness             |

References are exactly `{id}` or `{local}`. Creation keys are unique lowercase
letters, digits and underscores, up to 32 characters. The reserved object key
`__proto__` is rejected before acceptance. IDs are allocated before
resolving local references, including a destination declared later in the batch.
Placements are `end`, or `before`/`after` with an actual same-parent anchor.
Multiple insertions at an anchor preserve declared order. Receipts contain local
`idMap` and source-to-copy `duplicateIdMap` mappings. `duplicateMaps` contains
complete `{sourceId, blockId}` entries per local copy key, including when the same
source is copied several times. Opaque source IDs remain values in these entries.

For `step_add`, placement after an unconnected Step automatically saves
predecessor → new. To insert into A → B, supply
`connection: { predecessor: { id: "A" }, successor: { id: "B" } }` alongside
the sibling placement. The owner checks that A still points to B and saves
A → new → B atomically. A null successor asserts that A has no continuation.
These references also support forward locals. Placement before a Step infers
only a unique incoming default edge. A connected after-anchor or a before-anchor
without a unique default predecessor returns `AMBIGUOUS_INSERTION`. Name the
intended edge after reading it. Button/poll branches and other incoming routes
are never rewritten. Conflicting route commands in the same batch reject.

`connection: "none"` requests sibling-only placement. `end` alone also means
sibling order, without inferring a predecessor from the last stored rank or a
fork. An empty journey starts at 0,0 and its first ordered Step is the start.
New connected nodes default to a 41-unit visible horizontal gap measured from
Admin's shared 216-unit Step bounds. Collision checks include mounted action
rows. They shift only the new node along an unspecified axis. Explicit x/y stay
fixed; a fully specified overlapping position or coordinate overflow rejects
the whole save. Existing manual positions remain unchanged. Explicit graph
arrangement retains its separate semantics. If the placement anchor has missing
coordinates, initialize only those axes using Admin's collision-aware layout
before placing the new Step. Save the anchor coordinates in the same history
entry so opening Admin preserves the connected gap. Other unset Steps remain
unset until Admin initializes them. Creation, placement and connections
share one revision/history entry; undo/redo restores exact IDs, positions and
links under the existing conflict checks.

Creating a sole navigation Button or setting its action fills an empty Default
Next Step with the Button's live destination in the same journey. The final
validated batch must contain no other Button, poll option or action choice on
that Card. Existing defaults remain unchanged. An explicit `step_default_set`
destination, including `null`, takes precedence regardless of command order.
Untouched Cards, removed or disconnected Buttons, external actions and actions
that loop to their own Step do not infer a default.

To require visitors to click to continue, include `step_default_set` with
`destination: null` in the same `journey_edit` as the Button action. This also
applies when changing an existing Button whose Step already has an empty default.
For example, these commands change an existing Button while preserving
click-to-continue:

```json
[
  {
    "type": "action_set",
    "block": { "id": "button-id" },
    "action": { "kind": "step", "destination": { "id": "target-step-id" } }
  },
  {
    "type": "step_default_set",
    "step": { "id": "source-step-id" },
    "destination": null
  }
]
```

For new content, use `{ "local": "button_key" }` and
`{ "local": "source_step_key" }` instead of existing IDs. The inferred default
and Button action share the edit transaction, receipt and history entry. Undo
restores the previous default, redo restores the inferred route, and exact replay
returns the saved receipt without another write.

Step copies clear their default continuation and retain authorized action
destinations according to Admin's source rules. A copied sole navigation Button
can infer a new default under the same rules above. Standalone Video duplication is
unavailable; a whole-Step copy may include Video and preserved legacy descendants.
Standalone submit Button copies become ordinary Buttons. Host state is preserved.
This slice does not create poll/response families or acquire/attach media sources;
existing synthetic poll/response content exercises routing and structural copies.

Actions are whole subtype replacements: None, Step, external link, email, chat,
phone or SMS. Unrelated tracking fields survive. Submit Buttons allow only None
or Step. New destinations must be live Steps in the same authorized journey.
Default continuations must target a different Step, including through local
references. Explicit null still clears an existing continuation.
Unsafe navigation schemes and hidden owner/Host fields reject the entire batch.
Duplicate writes to one field or route, duplicate keys, invalid placements and
overlapping destructive gestures also reject without a partial save.

Deleting a Step leaves incoming default/action rows unchanged, including their
timestamps. The protected receipt reports those `affectedLinks`; reads identify
owned deleted destinations as unresolved. Unrelated edits remain valid. Proposing
a repair performs no write. Apply only requested or accepted repairs as explicit
route commands, either in a separate save or atomically with deletion. Delete-only
undo restores the same descendant IDs without touching incoming routes. A combined
inverse checks its recorded route values, so a later human route edit rejects the
whole undo instead of being overwritten. Redo of a removal compares every recorded
block field and the complete action state, including absence, inside the restored
subtree. Newer edits there reject with HISTORY_CONFLICT before changing content or
the history cursor; edits outside that subtree remain independent. Older removal
descriptors without action snapshots return HISTORY_UNAVAILABLE for redo rather
than hiding potentially newer work.

The save bound is 50 commands, 20 new Steps and 200 affected content objects,
including required descendants and duplicate/delete expansion. Oversized complete
gestures fail without partial effects. Structural restoration has no external
upload, generation or provider effect to reverse; successful media assets remain.

Manually verify structure, action routes and restoration across the local participants.

Record the observed state and pending checks using [TESTING.md](TESTING.md).

See [TESTING.md](TESTING.md) for unit commands and required manual observations.

## Polls, response fields and form destinations

Issue #10558 extends the same owning transaction and structural history participant.
Structural `block_add` and `step_add` accept `poll`, `multiselect` and `response`
content. Poll and multiselect options supply unique batch-local keys and labels.
Multiselect starts with at least two options. Responses and multiselects create
one shared submit Button and two distinct owned Icons when their Card lacks one.
The generated Button is returned as `<field-key>.submit` and accepts only None
or Step navigation. Existing legacy SignUp supports edits, never creation.

`poll_set`, the `poll_option_*` and `multiselect_option_*` commands,
`multiselect_set` and `options_reorder` preserve untouched option IDs and routes.
Deleting the final option is valid. Deletion clamps each nonnull bound in the
same saved batch and inverse, preserving null bounds. Explicit invalid bounds
reject the whole batch. Option images follow their owned subtree on removal;
media source selection belongs to the separate media participant.
The named Add-option gesture keeps the editor's 12-option limit. Existing larger
questions remain editable, and generic duplication retains its existing behavior.
Undo can restore recorded legacy bounds while rejecting a restoration that would
invalidate later human bounds it did not record.

`response_set` preserves omitted fields and clears nullable fields on null.
An explicit `responseType` resets the label using the supplied Admin `locale`,
defaulting to English, unless the command supplies a replacement label. Changing
to freeForm or phone clears both destination references. The mounted field limit
is 250 characters and rows are null or 1 through 4. `signup_set` and
`signup_icon_set` edit only the existing legacy submit label and owned icon.

Read `journey_read` with `view: form_destinations` for current safe integration IDs
and route names. No credential fields or visitor responses are returned.
`form_destination_set` accepts an existing integration ID and optional route ID,
or null to clear. Switching integration clears an omitted route. Only name/email
responses can select destinations. The owner checks current team membership,
actual journey team ownership, Growth Spaces availability and route membership
after owning locks, on forward writes and restoration. Integration rows remain
locked against local replacement/deletion until commit. Provider route GETs are
bounded and fail closed. Configuration creates no submissions, deliveries or syncs.

Manually verify form routes, revocation and restoration using synthetic issue-local state.

Record the observed state and pending checks using [TESTING.md](TESTING.md).

See [TESTING.md](TESTING.md) for unit commands and required manual observations.
