# Committed journey saves

`JourneySaveCounts` stores the original Admin/MCP save totals and separate
`adminActionCount`/`mcpActionCount` totals. Each pair begins at its own rollout. A missing
row reads as zero through `readJourneySaveCounts(tx, journeyId)`. No revision,
history or receipt backfill is performed. These are internal counts with no
GraphQL field, MCP tool, account identity or reporting dependency.

## Writer contract

After normal authorization, persist the intended journey's eligible content in
the owning database transaction. Then call:

```ts
await countJourneySave(tx, {
  journeyId: authorizedJourney.id,
  source: 'mcp',
  contentChanged: actualPlanHasWrites,
  actionCount: meaningfulAuthoredActions
})
```

The source is a server constant. Admin capture uses `'admin'`
at its authorized editor save sites. Neither value comes from request arguments,
headers, caller identity labels or stored journey content. Pass the explicit
directly edited owner, never a list of journeys invalidated by shared references.
Call once for each directly edited journey if a transaction edits several.

The caller establishes actual changes using its content planner or an equivalent
before/after comparison. MCP uses content create/patch plans and the structural
plan's changed object count, including theme/chat/customization entities and
structural undo/redo. Its exact replay returns before this path. The revision
cannot supply this decision: lifecycle changes and indirect invalidations also
advance it, and a prior revision advance must not hide a later direct edit.

Eligible changes are authored content, structure, navigation, appearance and
supported content settings. A supported media attachment counts with its content
save. A media job without attachment, reads, previews, eligibility changes,
lifecycle-only changes, background work and no-ops do not qualify. Do not call
with `contentChanged: true` for these operations. This counter grants no editing capability. The owning MCP path applies its
existing dynamic permission, feature and media checks.

The aggregate upsert uses PostgreSQL's transaction ID independently of
`JourneyRevision.lastTransactionId`. Repeated capture for one journey in the same
transaction increments once. Use one source per journey per transaction; the
first qualifying capture wins if callers mix sources. Rollback removes both the
content changes and the increment. Undo and redo add saves; they never subtract.
Failures after commit cannot erase a save.

## Editor actions

Admin action counting uses the authenticated resolver scope described in
[the Admin save contract](./adminJourneySaves.md#admin-action-identity). The key
insert and increment share the content transaction. Multiple transactions can add
several diagnostic saves while adding only one Admin action.

MCP calls the counter once after executing its plan. Each command that changes
persisted authored state contributes one action. Creating a Step also counts each
explicitly supplied content block and form option. Default Card wrappers, button
icons, generated submit controls, revision ticks and sibling-order repairs add
zero. A Card starter contributes one preset action plus its explicitly supplied
content overrides; expanded recipe defaults do not add actions. A later update is
another action. Writing an unchanged value contributes zero even in a mixed batch.
Undo and redo each contribute one when they save, regardless of restored row count.
The retained MCP operation receipt handles replay before the counter is called.

Read-only internal observation can select the four totals from
`prisma.journeySaveCounts.findUnique({ where: { journeyId }, select: {
  adminSaveCount: true, mcpSaveCount: true,
  adminActionCount: true, mcpActionCount: true
} })`. Treat a missing row as four zeros. Action totals are not backfilled from
save totals, revisions, history or receipts.

No source is installed on a session, pooled connection or global client. Only
this explicit call can count, so later transactions and older writers without
capture continue unchanged. Always pass the owning `TransactionClient`, not the
global client. Aggregate writes touch neither journey content nor its revision.
The additive table and foreign key can remain installed when rolling back API
binaries. Deleting a journey cascades its aggregate, without retaining events.
