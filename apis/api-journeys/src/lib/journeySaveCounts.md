# Committed journey saves

`JourneySaveCounts` stores two lifetime totals beginning at rollout. A missing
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
  contentChanged: actualPlanHasWrites
})
```

The source is a server constant. The Admin attribution follow-up uses `'admin'`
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
with `contentChanged: true` for these operations. Current dynamic draft authority
still excludes media writes and published saves; this counter grants no new
editing capability.

The aggregate upsert uses PostgreSQL's transaction ID independently of
`JourneyRevision.lastTransactionId`. Repeated capture for one journey in the same
transaction increments once. Use one source per journey per transaction; the
first qualifying capture wins if callers mix sources. Rollback removes both the
content changes and the increment. Undo and redo add saves; they never subtract.
Failures after commit cannot erase a save.

No source is installed on a session, pooled connection or global client. Only
this explicit call can count, so later transactions and older writers without
capture continue unchanged. Always pass the owning `TransactionClient`, not the
global client. Aggregate writes touch neither journey content nor its revision.
The additive table and foreign key can remain installed when rolling back API
binaries. Deleting a journey cascades its aggregate, without retaining events.
