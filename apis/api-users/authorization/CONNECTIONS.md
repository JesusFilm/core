# Personal connections and renewal

The protocol below describes fixed grants. Under #10764, fresh connections use
the versioned dynamic policy documented in [README.md](README.md). Dynamic
connections may be listed and disconnected, and an active matching connection
may receive fresh reconnect credentials without extending its deadline.
Dynamic renewal and access-change routes deny until #10765 implements them.
Existing fixed records are retained; their credentials cannot bypass the shared
eligibility setting or become dynamic through renewal.

Implements [#10574](https://github.com/JesusFilm/core/issues/10574), under PRD [#10157](https://github.com/JesusFilm/core/issues/10157). Admin's personal menu opens `/agents`. The owner sees the OAuth client ID, logical connection ID, selected journeys, mode, status and exact stored UTC expiry. Journey titles require current Admin access. An inaccessible journey displays only its grant identifier. Disconnected connections and pending authorization changes cannot be renewed.

## Browser and approval boundaries

The page uses normal Admin server-session authentication, verification and terms routing. Issuer requests require a fresh, verified Firebase token and the configured exact Admin origin. `POST /connections` returns at most 100 owner connections, a cursor and CSRF value, and creates a signed, HttpOnly, SameSite Strict management cookie valid for ten minutes. Keep Admin and issuer on the same browser site, including the same loopback hostname locally. Responses and Admin pages prohibit caching. The cookie binds the user, original Firebase sign-in and account creation identity; possession of an MCP token or connection ID gives no management access.

`POST /connections/:id/review` requires the cookie, matching CSRF value, OAuth client ID and expected connection version. It accepts only day/week/month/year durations. Its single-use review is bound to that session, owner, client, connection and version for one minute. No request accepts a client-supplied expiry, journey selection or mode change. A new list request replaces the management session, so another tab or refresh can invalidate an older review. Refresh the list and review again on conflicts.

Under the accepted timing clarification in [#10574 AC2](https://github.com/JesusFilm/core/issues/10574), [PRD #10157 A14](https://github.com/JesusFilm/core/issues/10157) and [decision #10566](https://github.com/JesusFilm/core/issues/10566), review shows the server's estimated absolute **if-approved-now** deadline and warns when the chosen duration shortens consent. `POST /connections/:id/approve` computes the authoritative expiry from database `clock_timestamp()` after final locks, plus the approved duration. The approval receipt and refreshed list display that exact stored deadline. A review delay or lock wait can move it later than the estimate; equality is not required. Review time and the prior expiry are never the start of the new period. Calendar months and years use the existing UTC month-end/leap-year clamping rules.

Before the authoritative permission read, capture stable account, connection, journey and direct-membership gates. An initial eligibility read discovers teams only; capture team/membership generations, discard that read's permissions, and read eligibility again. A changed ownership relationship requires another review. Acquire gates in code-point order, then the connection, then the review. No remote identity, gateway or provider call runs inside this transaction. After waits, reject closed/changed gates, a stale version, account replacement, expired management/review state or terminal disconnect. Natural consent expiry permits explicit renewal, but gives no data authority while expired.

Approval atomically creates a replacement OAuth grant, deletes the old grant/code/access/refresh artifacts, advances the existing connection version and gate generation, records approval/expiry and marks credentials pending. It retains the same connection ID, user/client, mode and selected journey IDs. Pending authorization withdrawal cannot be cancelled by renewal. Accepted read/output permits retain their original identity and require positive executor settlement; renewal never treats their age as proof of completion. New protected output requires current authorization.

## Automatic removal of revoked connections

Issue #10990 removes the separate Delete action and public endpoint. The owner
query selects `revokedAt: null` alongside its existing owner/environment and
cursor predicates, before its limit. Old disconnected rows and previously hidden
revoked rows disappear. Expired unrevoked rows remain available for renewal.
No connection, audit, grant revocation or settlement records are deleted.
A fresh approval from the same client may create a new connection with its own
identity and history.

Admin removes a card after a successful disconnect response with `status: complete`.
A failed or unsettled response does not confirm completion. A `pending` response
keeps the local card pending with its actions disabled. The existing withdrawal
protocol records `revokedAt` when admission closes, before accepted work settles.
Consequently a later owner-list request omits that revoked row even if settlement
is still pending. Its durable `ConnectionChange` and read permits remain available
to the coordinator; list visibility is not settlement evidence.

## Retire the legacy visibility column

The release owner applies and qualifies this migration in shared environments.
This is an intentional column drop, rather than an additive migration. Do not run
it as an automatic migration-before-binary rollout with old Users replicas alive.

1. Before rollout, run this read-only precheck with an authorized migration role
   against the legacy Users database. Record only the count in the release evidence.

   ```sql
   SELECT count(*) AS invalid_hidden_connections
   FROM "UserAIAgent"
   WHERE "deletedAt" IS NOT NULL AND "revokedAt" IS NULL;
   ```

   The result must be zero. Otherwise stop the rollout. Investigate each anomaly
   with the release owner. Do not clear `deletedAt` or fabricate `revokedAt` to
   make it pass, since either changes visibility or connection authority.
   The migration repeats the invariant check under an exclusive table lock and
   aborts before the drop if it fails, including changes after the precheck.

2. Deploy the new Users binary with the column still present. New Prisma clients
   tolerate the extra column. Old and new binaries may coexist only in this phase;
   old Admin clients can no longer use Delete on new Users replicas. Stop routing
   old clients and remove the former Delete route from the issuer ingress allowlist.
3. Drain and stop every old Users binary, worker and other consumer built with a
   Prisma client that still selects `UserAIAgent.deletedAt`. Verify image/build
   identities and pending work with the release owner. A default Prisma model read
   selects the column even without an explicit field reference. Old clients fail
   after the drop; a rolling drop with mixed clients is unsupported.
4. Apply the guarded migration with the migration role, then qualify the new
   binaries, list paging, withdrawal settlement, retention and fresh approval.
   Preserve the existing runtime-role grants and audit/settlement records.

Before the drop, binary rollback can retain the extra column. An old binary still
shows disconnected rows according to its legacy list behavior. After the drop,
first stop new writes and restore the nullable `deletedAt TIMESTAMP(3)` column
using a separately reviewed release-owner recovery migration before starting an
old binary. Preserve or restore the legacy visibility timestamps from the release
backup if the old list must retain its exact hidden-row state. Adding a null column
alone satisfies old client SQL but makes old disconnected/hidden rows visible.
Never reverse revocation or delete settlement/audit records for rollback. Qualify
backup/recovery and binary compatibility on disposable data before shared rollout.

Manual Admin/Firebase, old disconnected/hidden rows, pending settlement, expired
renewal and same-client fresh approval checks remain on the supervisor's feature
checklist. Unit mocks do not qualify those assembled flows.

## Reconnect after renewal

Restart connection authorization from the agent. The normal consent page offers **Reconnect connection** only for that verified owner/client's active connections. Select the matching connection ID, review its unchanged resources/mode and exact stored expiry, and approve. Server-side binding and expected-version checks repeat at review and final approval. An abandoned callback or expired authorization code can repeat this flow on the same connection. The OAuth callback issues fresh credentials for the same logical connection. It does not renew consent again. Creating a separate connection instead creates a separate identity and cannot inherit the first connection's history.

Renewal updates only consent/credential state and adds minimal audit events. It does not reset read permits, usage counters, completed-result/audit timestamps or job state, and does not touch saved content or media. The [saved edit participant](../../../mcps/next-steps/SAVED_EDITS.md) consumes this stable connection identity. A renewal at or after the prior expiry plus 30 days advances `historyGeneration`; an earlier renewal preserves eligible inverses. Result deadlines remain bound to original completion. Owning cleanup uses a locked authority lifecycle snapshot so renewal cannot revive expired inverses or lose eligible history during a lock wait.

Access changes and explicit disconnect are implemented by #10575. See [WITHDRAWAL.md](WITHDRAWAL.md) for owner approval, durable Pending/Complete changes, real read/output participants and recovery. They share `UserAIAgent.version`, gate generations and the deterministic lock order, and close admission before draining accepted participants.

## Reproduce local verification

Use the [API Users local workflow](../../../mcps/next-steps/LOCAL_AUTHORIZATION.md) with issue-specific Users/Journeys state and distinct profile, authority and migration roles. Old Auth storage stays intact.

MCP automated checks are unit-only under #10799. See [the unit command contract](../../../mcps/next-steps/TESTING.md). Required local behavior, authorization, database, startup/image and rollback observations remain manual checks. Record unexecuted checks as pending; unit results do not qualify those behaviors.
