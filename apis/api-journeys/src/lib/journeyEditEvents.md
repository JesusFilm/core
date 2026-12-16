# Committed journey edits

`captureJourneyEdits` records accepted actions in the Journeys content transaction.
The owning save path supplies the authenticated creator ID, journey ID,
server-assigned source, broad kind and accepted action count. The module resolves
the owning team from that transaction and serializes the minimum event fields.
Prisma generates each row ID and the database supplies occurrence time. The
writer neither starts a transaction nor imports a global database client.

Authorization, meaningful-change decisions and replay acceptance belong to the
owning save path. MCP calls capture after its locked content plan executes, using
the planner's authored action count. Explicit children count under that existing
policy; generated defaults do not. Generic `edit` is used for accepted forward
actions, and a successful Undo or Redo records one event of that kind. Exact
receipts return before capture. Preflight, denied edits and no-ops do not capture.
Any subsequent transaction failure rolls back content and events together.

The interface also accepts `admin` for #11044. This ticket adds no Admin capture
and does not move historical Admin keys or change their replay semantics.

## Retention and deletion

`JourneyEditEvent` stores only its ID, creator account ID, journey ID, owning team
ID at edit time, occurrence time, source and broad operation kind. These are ID
snapshots with no foreign keys to accounts, journeys or teams. Deleting those
records does not cascade into event history. There is no expiry or backfill from
legacy totals, and no content, block IDs, prompts, profile copies, credentials or
visitor data. Ordinary account deletion and its journey/team classification are
unchanged. Internal profile resolution must be optional and retain counts when
an account no longer exists. MCP's `creatorId` is the authority's immutable
authenticated `userId`, the Firebase UID. Optional Users profile lookup uses
`User.userId`, not the profile row's `User.id`. No conflicting deletion instruction was found in
the repository guidance or the existing Journeys deletion implementation.

## Internal count query

Run this read-only Prisma query from an authorized internal script, against the
issue-isolated database for branch evidence. Use a half-open UTC interval. Omit
`creatorId` for the source's overall count, or `source` for both sources. This is
not a public GraphQL field or a dashboard.

```ts
import { prisma } from '@core/prisma/journeys/client'

const count = await prisma.journeyEditEvent.count({
  where: {
    occurredAt: {
      gte: new Date('2026-12-16T00:00:00Z'),
      lt: new Date('2026-12-17T00:00:00Z')
    },
    source: 'mcp',
    creatorId: 'synthetic-creator'
  }
})
```

Before a five-action MCP batch, record this count, the current team and the exact
payload and idempotency key. Change five independent existing blocks and include
one unchanged operation as a control. Expected count deltas are five for the
batch, zero for that exact replay and one for Undo. Read event rows to check
creator, journey, original team, source and database time. Also observe actual
transaction rollback and deletion retention in a disposable database.

Use the [authorized runtime](../../../../mcps/next-steps/LOCAL_AUTHORIZATION.md),
synthetic identities and an approved View and Edit connection. Controlled unit
results and direct writer/database observations do not qualify this authorized
MCP check. Record missing participants and unexecuted checks in the PR. Keep
#11042, #11043 and #11044 together for staging; #11045 retains its separate
destructive-migration and rollback gate.
