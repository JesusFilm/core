# Committed journey edits

`captureJourneyEdits` records accepted actions inside the owning content
transaction. It resolves the current owning team, serializes the minimum fields,
and persists events. Prisma generates row IDs; PostgreSQL supplies occurrence
time. It never opens another transaction or imports a global database client.

MCP supplies its authenticated creator and accepted authored-action count after
its locked content plan executes. Explicit children count under its existing
policy; generated defaults do not. Forward actions use `edit`; a saved Undo or
Redo contributes one row. Exact receipts return before capture.

Admin save modules establish authorization, actual persisted changes and directly
edited journeys. They pass those journeys to the same capture module. The module
uses the authenticated action scope for the creator and replay hash, accepts the
Journey/action key with a unique insert, and writes one Admin event only for a
new key. Both writes use the content transaction. Errors propagate so content,
keys and events roll back together. Several writes from one Command contribute
one event per directly edited journey, including concurrent requests. A later
Command contributes another event. No-op, denied and failed saves accept no key.

The historical hash remains SHA-256 of `JSON.stringify([authenticatedUserId,
actionId])`. Missing or invalid action UUIDs get a new server UUID per mutation
resolver. Valid IDs remain intact even when descriptive metadata is invalid.
The shared CommandProvider marks Undo and Redo centrally. Apollo sends only those
two metadata values; the gateway forwards them only to Journeys, which validates
them again. Otherwise a save uses its reliable backend category or generic
`edit`. Client metadata cannot select MCP source or grant editing authority.

## Replay-key migration and compatibility

The generated #11044 migration replaces only the `JourneyAdminAction.journeyId`
foreign key, pointing it at `Journey.id` instead of
`JourneySaveCounts.journeyId`. It preserves every key and the composite primary
key. New journeys need no counter row. Pre-cutover keys still suppress events.
No legacy totals are written, reset or backfilled. The old counter table stays
for #11045's separate receiving-environment and rollback gate.

This is a foreign-key replacement, not a table/column drop or data rewrite.
It loosens the old requirement that a counter row exist. The preceding build
keeps using its old Prisma shape without writing counters or keys. Qualify the
assembled old/new builds and rollback target before deployment. Run the first
three analytics slices together on staging and record the reviewer, builds and
comparison under #10953.

## Retention and identity

Events contain only row ID, creator account ID, journey ID, owning team ID at edit
time, occurrence time, source and broad kind. ID snapshots have no foreign keys
to accounts, journeys or teams, so deleting those records retains counts. There
is no expiry or historical-total backfill. Never store content, block IDs, prompts,
profile copies, credentials or visitor data. Ordinary account deletion stays
unchanged.

Both sources identify creators by immutable Firebase UID. Optional Users profile
lookups use `User.userId`, not `User.id`. Team reports group the event's `teamId`,
not current Journey ownership. A team move affects only later events. Retain rows
when names, teams or journeys can no longer be resolved.

## Restricted read-only reporting

Run these parameterized PostgreSQL queries only through an approved internal
connection with SELECT access to `JourneyEditEvent`. Use a read-only transaction,
a bounded UTC interval and a statement timeout. Bind parameters through the DB
client; do not interpolate creator IDs or dates into SQL. No app UI, public API,
dashboard, Try Now telemetry or creator-data export is added.

Every query uses inclusive start and exclusive end. Choose matching rollout and
date coverage for both sources. Counts describe saved actions, not connections,
sessions or a causal productivity comparison. Admin includes any caller saving
through the ordinary Admin path, including a browser agent.

Creator activity, distinct edited journeys, team coverage and operation kinds:

```sql
PREPARE journey_creator_activity(timestamptz, timestamptz, text[], text[]) AS
SELECT "creatorId", source,
       count(*) AS edits,
       count(DISTINCT "journeyId") AS journeys,
       count(DISTINCT "teamId") AS teams,
       count(*) FILTER (WHERE kind = 'undo') AS undos,
       count(*) FILTER (WHERE kind = 'redo') AS redos
FROM "JourneyEditEvent"
WHERE "occurredAt" >= $1 AND "occurredAt" < $2
  AND ($3 IS NULL OR "creatorId" = ANY($3))
  AND ($4 IS NULL OR "teamId" = ANY($4))
GROUP BY "creatorId", source
ORDER BY edits DESC, "creatorId", source;
```

Bind `$1`/`$2` to start/end, `$3` to an optional creator cohort and `$4` to optional
historical team IDs. NULL means all; an empty array selects none. Counts with no
matching activity are absent, not proof that an account or connection is absent.

Team activity uses the same date and cohort parameters:

```sql
PREPARE journey_team_activity(timestamptz, timestamptz, text[], text[]) AS
SELECT "teamId", source,
       count(*) AS edits,
       count(DISTINCT "creatorId") AS creators,
       count(DISTINCT "journeyId") AS journeys
FROM "JourneyEditEvent"
WHERE "occurredAt" >= $1 AND "occurredAt" < $2
  AND ($3 IS NULL OR "creatorId" = ANY($3))
  AND ($4 IS NULL OR "teamId" = ANY($4))
GROUP BY "teamId", source
ORDER BY edits DESC, "teamId", source;
```

Compare MCP with the same creators' Admin baseline, and with all Admin creators
in the same dates and optional historical teams. Pass `$3` for an explicit
cohort. With NULL, the cohort is creators with MCP events in this interval and
team scope. The overall Admin baseline deliberately ignores the creator cohort.
Zero activity produces a zero row for each comparison population:

```sql
PREPARE journey_source_comparison(timestamptz, timestamptz, text[], text[]) AS
WITH scoped AS (
  SELECT * FROM "JourneyEditEvent"
  WHERE "occurredAt" >= $1 AND "occurredAt" < $2
    AND ($4 IS NULL OR "teamId" = ANY($4))
), cohort AS (
  SELECT unnest($3) AS "creatorId" WHERE $3 IS NOT NULL
  UNION
  SELECT DISTINCT "creatorId" FROM scoped
  WHERE $3 IS NULL AND source = 'mcp'
), populations(label, source, overall) AS (
  VALUES ('same_creators_admin', 'admin', false),
         ('same_creators_mcp', 'mcp', false),
         ('overall_admin', 'admin', true)
)
SELECT p.label,
       count(e.id) AS edits,
       count(DISTINCT e."creatorId") AS creators,
       count(DISTINCT e."journeyId") AS journeys
FROM populations p
LEFT JOIN scoped e ON e.source::text = p.source
  AND (p.overall OR e."creatorId" IN (SELECT "creatorId" FROM cohort))
GROUP BY p.label
ORDER BY p.label;
```

Resolve optional display names separately in the Users database, with only the
creator IDs returned above. Do not join across databases, require a profile for
counting, or persist profile copies in Journeys:

```sql
PREPARE journey_creator_names(text[]) AS
SELECT "userId", "firstName", "lastName"
FROM "User" WHERE "userId" = ANY($1);
```

Map these names onto the already-counted rows by Firebase UID. Keep unmatched
rows and their original IDs/counts; display `Deleted account / name unavailable`.
A failed profile lookup also means unavailable, not zero activity.

For active connections and distinct owners, use the Users connection inventory
separately. Bind the configured environment and observation instant:

```sql
PREPARE journey_active_connections(text, timestamp) AS
SELECT count(*) AS connections, count(DISTINCT "userId") AS owners
FROM "UserAIAgent"
WHERE environment = $1 AND "revokedAt" IS NULL AND "expiresAt" > $2;
```

This is an inventory snapshot. It is not edit activity or a historical active
connection count. Use the existing authorized management interface if eligibility
or pending credential state matters; do not derive these counts from events or
read credentials/OAuth artifacts for reporting.

## Branch and staging evidence

Use the [authorized local runtime](../../../../mcps/next-steps/LOCAL_AUTHORIZATION.md),
an issue-isolated database, two synthetic creators on separate teams, a signed-in
Admin editor and an approved View and Edit agent. Disabled-auth startup and
controlled unit tests do not qualify the assembled authorization path.

Record expected/observed event deltas for an Admin Command with two mutations
`1`, Undo `1`, Redo `1`, five independently changed existing blocks via MCP `5`,
and replay of the exact MCP payload/key `0`. Include an unchanged control. A fresh
journey with no counter row must capture its first Admin action `1`; replaying a
pre-cutover Admin key adds `0`. Capture action headers and kinds without tokens.
Compare distinct journeys, creator cohorts and overall Admin counts with the
queries above, including events exactly on both date boundaries. Move a journey
to a different team, edit again, and retain earlier team attribution. Remove a
synthetic profile and retain its counts with an unavailable name. Force a failure
after capture and verify content, key and event disappear together.

Keep direct database/writer observations separate from approved Admin/MCP saves.
Record missing participants and unexecuted checks in the PR's deferred checklist.
Complete the combined staging comparison under #10953 with its reviewer and
builds identified. #11045 retains its destructive-migration gate.
