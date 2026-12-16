# Admin save boundaries and action identity

Issue #11042 retires the lifetime Admin and MCP save/action totals under #10953.
Ordinary content saves retain their transactions, authorization and persisted
change detection. They no longer read or write `JourneySaveCounts`. Issue #11044 captures committed
Admin events through the common `captureJourneyEdits` module, which accepts
`JourneyAdminAction` keys atomically with events in the content transaction.
Historical keys remain valid.
See the [retirement and cutover contract](./journeySaveCounts.md).

## Admin action identity

`CommandProvider` creates a fresh UUID for each execute, undo and redo invocation,
including successive commands with the same undo-stack ID. Undo and Redo carry
validated descriptive metadata through the same context. Callbacks pass their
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
The correlation ID cannot authorize a write or choose its analytics source.
Missing or invalid Undo/Redo metadata preserves the valid action ID and falls
back to a backend category or generic edit. The common capture module uses this
authenticated scope for creator attribution and replay acceptance.

`JourneyAdminAction` stores only journey IDs and opaque historical deduplication
hashes. Its owning relation now points directly to Journey, preserving the composite
Journey/action primary key and all historical hashes. A new Journey needs no
counter row for its first event. Existing journey-deletion cascades for replay
keys remain unchanged; event snapshots have no cascading relations.

## Retained save paths

| Ordinary save path                                                | Save boundary                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typed block creates, including steps, cards and media attachments | Creation and journey timestamp updates remain in the existing transaction.                                                                                                                                                             |
| Typed block updates, including text and ready media references    | Shared `block/service.ts:update` retains persisted before/after comparisons.                                                                                                                                                           |
| Block delete and restore                                          | Actual soft-delete/restore changes, including undo/redo, remain transactional.                                                                                                                                                         |
| Block/step order and step positions                               | Compare each written row in the existing transaction. Position batches can edit several journeys.                                                                                                                                      |
| Block/step duplication                                            | Recursive reads, creates, relation restoration and reordering use the resolver's existing transaction.                                                                                                                                 |
| Generic and typed actions                                         | The owner remains the authorized parent block's journey, independent of the action's legacy journey destination. First inserts use the unique key to serialize competing creations; existing rows are compared under their write lock. |
| Journey content and presentation                                  | Authored title, description, language, SEO text, creator/media/host references, theme selection, website mode, visible controls, display title, menu and diagram positions retain their comparisons.                                   |
| Journey font themes                                               | Create/update/delete retain the save transaction and existing validation.                                                                                                                                                              |
| Chat buttons                                                      | Create/update/remove retain their transactions and before/after owner detection. Derived customization recalculation stays outside the save boundary.                                                                                  |

## Change detection and transactions

`saveAdminContent` locks the row that the existing write would lock, reads its
content, performs the write, then compares persisted content. It retains direct
owner validation for a meaningful change, then calls the common capture module
for each directly edited journey. The common module accepts a key and writes one
Admin event only if that key is new. Journey comparisons select content
fields explicitly. Timestamps, export order and actor metadata are excluded.
No-op comparisons return the existing save result. No new journey-wide lock or
session source is installed. Creation, successful duplication, first action
insertion and actual action deletion use their existing successful write outcomes
before calling capture. All event/key writes stay in the owning transaction.

Block deletion rechecks the current block after acquiring that row lock. An
overlapping request that already deleted the block makes the later request fail
with `NOT_FOUND` before rewriting the deletion timestamp or reordering siblings.
Deletion uses the current row's parent and order fields.

Direct action, theme and chat writes retain interactive transactions. Duplication
passes the transaction through recursive helpers, so failure rolls back children
and sibling order. The write sequence, revision triggers, customization
recalculation and authorization are preserved.

Dedicated AI generation, translation, customization application/recalculation,
provider jobs, worker maintenance and whole-journey creation/duplication remain
outside these ordinary editor save boundaries. A revision advance alone cannot
identify an authored change, because lifecycle changes and indirectly referenced
journeys can also advance revisions.
