# Retired journey save and action totals

Issue #11045 removes the retired `JourneySaveCounts` Prisma model, Journey
relation and table under #10953. The new forward migration follows #11044's
migration, which points `JourneyAdminAction.journeyId` directly at `Journey.id`.
Applied migrations remain unchanged. The drop does not cascade to other tables.

Historical Admin replay keys, their composite primary key and Journey deletion
cascade remain intact. The per-edit `JourneyEditEvent` rows remain independent
snapshots. No lifetime totals become events, because those totals lack
reconstructable creator and occurrence attribution. Reporting uses the
[committed edit events and read-only queries](./journeyEditEvents.md).

## Save compatibility

The authorized Admin save transactions, persisted change comparisons and action
identity plumbing remain in place. Replaying a historical Admin key accepts no
new key or event, even if content is saved again. A new action captures one event
per directly edited Journey, with no counter row required.

MCP retains its executable plans, meaningful action counts, content-change
detection, exact idempotency receipts, history, permission checks, undo/redo,
revision updates and editor notices. Its events stay in the content transaction.
The drop changes no public API or permission behavior.

## Release gate

This PR prepares and verifies the destructive migration locally. It does not
authorize applying it to a shared database. Keep the drop out of the initial
staging rollout of #11042, #11043 and #11044. Promote those three together and
complete their combined staging analytics and save-regression checks first.

Before incorporating or deploying the drop, the release owner must record:

- Every receiving environment and its deployed build that no longer reads or
  writes the legacy table, including workers and other consumers.
- The successful combined replacement staging checks under #10953, with the
  reviewer and build commits identified.
- A rollback image that has been qualified without the table. Rolling code back
  does not restore a dropped table. Builds that still access it are incompatible.
- Whether the lifetime totals need an approved internal export before the drop.
  If required, preserve that copy before applying the migration. Do not add those
  totals to the event stream.
- The predecessor key migration is applied and no foreign key still targets the
  retired table. Resolve unexpected references before proceeding, without
  adding `CASCADE` to the drop.

Use the existing release-owner staged migration path only after that evidence is
accepted. This branch authorizes no staging/main/production promotion or live
migration.

### Read-only foreign-key check

Run this against the receiving Journeys database before applying the drop, using
an approved read-only connection. Record the environment, deployed revision, and
result with the release evidence.

```sql
BEGIN READ ONLY;

SELECT
  to_regclass('public."JourneySaveCounts"') IS NOT NULL AS legacy_table_present,
  (
    SELECT count(*)
    FROM pg_catalog.pg_constraint
    WHERE contype = 'f'
      AND confrelid = to_regclass('public."JourneySaveCounts"')
  ) AS foreign_keys_to_legacy_table,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE contype = 'f'
      AND conname = 'JourneyAdminAction_journeyId_fkey'
      AND convalidated
      AND conrelid = to_regclass('public."JourneyAdminAction"')
      AND confrelid = to_regclass('public."Journey"')
  ) AS admin_replay_key_references_journey;

ROLLBACK;
```

Before the drop, expect `true`, `0`, and `true` in that order.

## Disposable branch verification

Use only a new issue-specific local database and synthetic data. Apply the
predecessor migrations, then seed a legacy counter row, a historical Admin key
and one event for each source. Save their exact rows and the database catalogue
before the drop. Confirm the key points at Journey and no foreign key points at
the counter table.

With `PG_DATABASE_URL_JOURNEYS` pointing at that disposable database, run from
the repository root:

```sh
pnpm exec prisma migrate deploy --config libs/prisma/journeys/prisma.config.ts
DISABLE_ERD=true pnpm exec nx run prisma-journeys:prisma-generate
pnpm exec nx run api-journeys:test-unit
```

Inspect the generated migration SQL and catalogue after deployment. The legacy
table must be absent; saved keys and both source events must be identical. Check
for surviving functions, triggers, views and foreign keys that mention the old
table. Verify historical and same-action Admin replay add zero events, a new
Admin action adds one, and a five-action MCP save adds five. Exact MCP payload/key
replay must retain its original receipt and add zero events. Check rollback of
content, keys and events together on failure.

On a separate disposable database, add a synthetic foreign key pointing to
`JourneySaveCounts` and run the drop migration. Expect PostgreSQL to reject it.
Confirm the table, its original foreign key, the synthetic reference, and the
seeded rows survive the failed migration. The single `DROP TABLE` statement
removes the table's own constraints only when the drop succeeds.

Record direct database/writer observations separately from signed-in Admin and
approved MCP runtime checks. Use the
[authorized local runtime](../../../../mcps/next-steps/LOCAL_AUTHORIZATION.md)
for those assembled checks. Name missing participants and retain unexecuted
checks in the PR's deferred feature checklist. Neither unit tests nor a local
database observation replaces the release gate above.
