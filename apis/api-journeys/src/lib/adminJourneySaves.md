# Admin saves vs. MCP saves

Capture begins when the instrumented API rolls out. Both counters are lifetime
totals. A qualifying transaction adds one save for each journey it directly
changes. Separate mutations in one editor gesture can add several saves.

Action totals start at the action-counter rollout, independently of existing
save totals. Admin counts one initiating editor action across all its committed
mutations. MCP counts the meaningful authored operations in its executable plan.
Neither total infers history or adds a reporting interface.

The source is chosen by the server save path. An authorized script using an
ordinary mutation counts as Admin, regardless of its descriptive client header.
The verified MCP transaction continues to count only as MCP. Nothing is stored
on a database connection. The frontend supplies only an action correlation ID,
which cannot choose the source or authorize a write.

## Admin action identity

`CommandProvider` creates a fresh UUID for each execute, undo and redo invocation,
including successive commands with the same undo-stack ID. Callbacks pass their
second argument, `actionContext`, to every mutation's Apollo `context`, including
calls after an await. The creation and duplication adapters forward that argument.
Standalone image selection/deletion and bulk goal URL updates explicitly share
one context across their saves. Clearing a video forwards its initiating context
from poster deletion into the video command; undo and redo still use fresh IDs.
A standalone mutation gets a fresh UUID in `AdminActionLink` before debouncing,
queuing or authentication. A GraphQL operation with several mutation fields shares
that identity. The gateway forwards `x-journey-admin-action-id` to Journeys only.

The backend scopes that UUID to the authenticated actor and hashes the pair. A
missing or invalid UUID gets a fresh server ID per mutation resolver, preserving
older clients' standalone saves. Existing resolvers still perform authorization.
Only a qualifying persisted change inserts the opaque key for its owning journey.
A unique journey/key constraint deduplicates concurrent commits and exact replays.
Later actions use fresh keys, even when updating the same block. No-op, denied and
rolled-back writes retain no key or action increment.

`JourneyAdminAction` stores only journey IDs and opaque deduplication hashes. It has
no account, content, event-type or timestamp fields. Retain keys with the lifetime
action total so an old replay cannot count again. Journey deletion cascades both
counts and keys. There is no event log or public query.

## Coverage

| Ordinary save path                                                            | Capture                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typed block creates, including StepBlock, CardBlock and media attachments     | Explicit capture after creation in the existing transaction.                                                                                                                                                                                                               |
| Typed block updates, including authored text and ready media references       | Shared `block/service.ts:update`, with persisted before/after comparisons.                                                                                                                                                                                                 |
| Block delete and restore                                                      | Actual soft-delete/restore change, including existing undo/redo saves.                                                                                                                                                                                                     |
| Block/step order and step positions                                           | Compare each written row in the existing transaction; the shared counter deduplicates by journey. Position batches can directly edit several journeys.                                                                                                                     |
| Block/step duplication                                                        | Recursive reads, creates, relation restoration and reordering use the resolver's existing transaction. Capture the directly edited journey after the writes.                                                                                                               |
| Generic and typed actions, including links, email, phone, chat and navigation | The owner is the authorized parent block's journey, never the action's legacy journey destination. First inserts use the unique key to serialize competing creations; existing rows are compared under their write lock. Action removal uses the actual deleted-row count. |
| Journey content and presentation                                              | Authored title, description, language, SEO text, creator/media/host references, theme selection, website mode, visible controls, display title, menu and diagram positions.                                                                                                |
| Journey font theme create/update/delete                                       | Capture within the save transaction; actor metadata alone does not qualify.                                                                                                                                                                                                |
| Chat button create/update/remove                                              | Capture each distinct persisted before/after owner, so relocation counts both journeys and a same-owner edit counts once. Derived customization recalculation stays outside capture. Existing authentication and write behavior are preserved.                             |

Existing helpers retain their defaults for callers that do not request Admin
capture. MCP and background callers do not acquire Admin attribution implicitly.

## Exclusions

No-ops, denied or rolled-back saves, read/preview traffic, maintenance timestamps,
export order and actor metadata do not count. Neither do publication, archive,
trash, restore or transfer of a whole journey, permission changes, AI eligibility,
template/feature flags, slug/distribution management, tags, strategy settings or
analytics labels alone. A journey that only references an edited block can
advance its revision without receiving a save.

Dedicated AI generation, translation, customization application/recalculation,
provider jobs and worker maintenance remain uninstrumented. Whole-journey
creation/duplication is outside the existing journey editor save coverage.
Attaching a ready media reference through a covered mutation qualifies; provider
processing without attachment does not.

## Transactions

`saveAdminContent` locks the row that the existing write would lock, reads its
content, performs the write, then compares persisted content before calling the
foundation's `countJourneySave` on the same transaction. Journey capture selects
content fields explicitly, so unrelated management changes cannot qualify it.
No new journey-wide lock or session source is installed.

Block deletion rechecks the current block after acquiring that row lock. An
overlapping request that already deleted the block makes the later request fail
with `NOT_FOUND` before it can rewrite the deletion timestamp, reorder siblings
or add another save. Deletion uses the current row's parent and order fields.

Direct action, theme and chat writes now include capture in an interactive
transaction. Duplication previously escaped its outer transaction through global
Prisma calls; passing that transaction through makes the existing intended batch
atomic. Failed duplication now rolls back its children and sibling order along
with capture. The existing write sequence and revision triggers remain in place.

The foundation's fixture setup and observation queries are documented in
[PR #10837](https://github.com/JesusFilm/core/pull/10837). Use an issue-specific
local database for manual verification and record exact deltas in the child PR.
The action-counter migration is additive. The public GraphQL schema is unchanged.
