# Retired journey save and action totals

Issue #11042 retires `JourneySaveCounts` under #10953. Admin and MCP saves no
longer read or write its lifetime save or action totals. The aggregate writer and
its default-zero read API have been removed. A missing legacy row stays absent
when content is saved.

The legacy total models remain. Existing
`JourneySaveCounts` rows and `JourneyAdminAction` deduplication keys remain on disk.
Issue #11044 moves only the action-key foreign key to Journey and resumes key
acceptance with committed Admin events. It preserves every stored key and the
unique Journey/action constraint. Do not clear, backfill or reinterpret old totals
as edit events. They describe
historical capture periods and cannot measure current activity.

## Save compatibility

The authorized Admin save transactions, persisted change comparisons and action
identity plumbing remain in place. MCP retains its executable plans and meaningful
action counts, content-change detection, idempotency receipts, history, undo/redo,
revision updates and editor notices. The counter retirement grants no permission
and changes no public schema.

New code uses the existing database layout without updating legacy totals. The
previous build can still use its counter tables and action keys after a
code rollback. The #11044 key relation no longer requires a counter row. This PR does not establish runtime rollback qualification.

## Cutover order

The replacement event table and MCP capture belong to #11043. Admin capture and
comparison queries belong to #11044. Promote #11042, #11043 and #11044 together
to staging after both capture sources are complete, so retirement does not create
a measurement gap. Removal of the legacy table belongs to #11045 and its separate
receiving-environment and rollback gate. Do not synthesize events from old totals.

## Manual branch verification

Use the [authorized local runtime](../../../../mcps/next-steps/LOCAL_AUTHORIZATION.md)
with an issue-isolated database such as `journeys_issue_11042` and synthetic users.
Use a signed-in Admin editor and an approved View and Edit agent for the same
AI-editable fixture journey. Disabled-auth startup proves health only.

Before either save, record the four totals and retained action keys for one
existing counter row, and confirm no counter row exists for a fresh fixture
journey. Read the rows directly with Prisma or a database client, preserving the
distinction between an absent row and a row of zeros. Save content from Admin and
MCP on both journeys, then repeat those observations. Existing rows and keys must
be unchanged and fresh rows must remain absent. Confirm saved content, Admin
action context, exact MCP replay receipts, undo/redo and editor notices separately.
Record the participants, build commits and before/after observations in the PR.

Verify old/new build compatibility against the compatible layout in that local
runtime. These observations remain required even when unit checks pass. Missing
authorized identities or services must be named in the deferred feature checklist.
