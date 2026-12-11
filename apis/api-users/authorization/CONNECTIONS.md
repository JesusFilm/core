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

## Delete a disconnected row

Issue #10972 adds `POST /connections/:id/delete`. Admin offers Delete only for
Disconnected rows. One selection hides the row immediately. A failed request
restores its position and shows a retry error. Refresh and a new Admin session
use the persisted list state.

The action requires the same exact Admin origin, fresh signed-in identity,
environment, management cookie, CSRF, client and expected version as owner
management. It locks the account gate and connection, rechecks identity bindings
and the session deadline, and rejects rows without `revokedAt` or with a pending
connection change. Expiry alone never makes a row eligible. A retry of an already
hidden disconnected row succeeds without changing its timestamp.

Only the database-clock `UserAIAgent.deletedAt` changes. The row, `revokedAt`,
grant state, version and history remain intact. Existing rows have null timestamps
and stay visible after disconnect until the owner deletes them. Every owner list
page includes `deletedAt: null` in its database filter before cursor/limit selection.

For the isolated preview, disconnect an expired synthetic connection and refresh.
Confirm it remains Disconnected, delete once, confirm immediate removal, then
refresh and open a new Admin session. Confirm the row stays absent and another
connection remains visible. Inspect the retained row, revocation timestamp and
history. Use the normal isolated workflow below; unit mocks do not establish this
manual evidence.

## Reconnect after renewal

Restart connection authorization from the agent. The normal consent page offers **Reconnect connection** only for that verified owner/client's active connections. Select the matching connection ID, review its unchanged resources/mode and exact stored expiry, and approve. Server-side binding and expected-version checks repeat at review and final approval. An abandoned callback or expired authorization code can repeat this flow on the same connection. The OAuth callback issues fresh credentials for the same logical connection. It does not renew consent again. Creating a separate connection instead creates a separate identity and cannot inherit the first connection's history.

Renewal updates only consent/credential state and adds minimal audit events. It does not reset read permits, usage counters, completed-result/audit timestamps or job state, and does not touch saved content or media. The [saved edit participant](../../../mcps/next-steps/SAVED_EDITS.md) consumes this stable connection identity. A renewal at or after the prior expiry plus 30 days advances `historyGeneration`; an earlier renewal preserves eligible inverses. Result deadlines remain bound to original completion. Owning cleanup uses a locked authority lifecycle snapshot so renewal cannot revive expired inverses or lose eligible history during a lock wait.

Access changes and explicit disconnect are implemented by #10575. See [WITHDRAWAL.md](WITHDRAWAL.md) for owner approval, durable Pending/Complete changes, real read/output participants and recovery. They share `UserAIAgent.version`, gate generations and the deterministic lock order, and close admission before draining accepted participants.

## Reproduce local verification

Use the [API Users local workflow](../../../mcps/next-steps/LOCAL_AUTHORIZATION.md) with issue-specific Users/Journeys state and distinct profile, authority and migration roles. Old Auth storage stays intact.

MCP automated checks are unit-only under #10799. See [the unit command contract](../../../mcps/next-steps/TESTING.md). Required local behavior, authorization, database, startup/image and rollback observations remain manual checks. Record unexecuted checks as pending; unit results do not qualify those behaviors.
