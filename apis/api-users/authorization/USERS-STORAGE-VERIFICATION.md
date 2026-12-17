# Users storage branch observations

Issue #10778, verified starting point
`d15d583dcd4931485589955c483c32adcc8446b5` on
`feature/11-12-SC-journeys-mcp`. PR #10809 supplies the extracted authority.
The native prerequisite chain through #10765, #10764, #10763, #10794, #10761
and #10799 was checked against the supervisor registry, current GitHub metadata
and `git merge-base --is-ancestor`. All prerequisite merge commits were included.
The implementing PR records its final tested head and base.

## Setup and generation

Used Node 24.22.3, pnpm 10.33.4 and `pnpm install --frozen-lockfile`.
The container initially supplied Node 24.21.0. A task-local Node installation
provided the repository-compatible version for the final checks. Apollo 2.34.0
and its GraphQL dependency were already installed. Codegen needed the existing
`/usr/local` npm prefix when using the task-local Node installation.

The reachable sidecar at `localhost:5432` reports PostgreSQL **13.23**, not 16.
All database results below are supplemental PG13 observations. PG16 verification
is pending and is not represented as passed.

Used only synthetic issue-specific databases:

- `users_issue_10778`: Prisma's generated migration development database.
- `users_issue_10778_fresh`: historical Users migrations, no profile records,
  followed by the new migration using a dedicated restricted migrator.
- `users_issue_10778_populated`: historical Users migrations, a representative
  profile and deletion-audit record, inherited profile-reader role and existing
  profile-migrator default grants, followed by the same dedicated migration.
- `auth_issue_10778_sentinel`: an isolated retained old-storage sentinel.
- `auth_issue_10778_rollback`: the unchanged Auth migrations, dedicated old roles
  and synthetic old registration used for the persistence rollback observation.

The synthetic Users owner removed PUBLIC schema CREATE and database TEMP before
role provisioning. The committed setup scripts do not alter those shared ACLs.
Historical Users migrations ran with the fixture administrator. The new migration
ran with the dedicated authorization migrator through
`prisma migrate deploy --config libs/prisma/users/prisma.config.ts`, supplying
that credential through `PG_DATABASE_URL_USERS`. Profile/audit ownership and
historical migration files stayed unchanged. No shared database was used/reset.

Prisma generated `20261201210826_user_ai_agents` with `migrate dev`, using
`PG_DATABASE_URL_USERS` pointed at the issue's development database. Its SQL only
creates tables/indexes and the restrictive FK on the new approval table.
Ran Prisma generation with `DISABLE_ERD=true`, API Users and gateway GraphQL
generation, and `nx run-many -t codegen --skip-nx-cache`. Public GraphQL and
frontend generated outputs remained unchanged. The private Prisma Pothos type
file was regenerated.

## Observed database behavior

Executed the committed role/grant/verification scripts on both synthetic Users
databases. Repeated setup/grants on the populated database succeeded. Ran actual
SQL under the explicit runtime and reader credentials, rather than asserting
reader denial from an administrator session.

| Observation                                                           | Actual result                                                                                                                                                                           |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explicit production Users authorization client and runtime-role check | Passed; `current_database()` was `users_issue_10778_populated` and current user was the restricted runtime                                                                              |
| Connection limits                                                     | Statement 5s, lock 3s, idle transaction 10s                                                                                                                                             |
| Production OAuth adapter write/read                                   | Synthetic Client persisted/read from Users                                                                                                                                              |
| Object placement                                                      | All 14 authority tables in Users; approval model is `UserAIAgent`                                                                                                                       |
| Reader profile/deletion-audit access                                  | Both SELECTs succeeded through inherited profile permissions                                                                                                                            |
| Reader authorization access                                           | SELECT on OAuthArtifact/UserAIAgent and INSERT/UPDATE on those objects denied                                                                                                           |
| Runtime DDL/profile writes                                            | CREATE TABLE in public and UPDATE User denied                                                                                                                                           |
| Privileged reader inspection                                          | Verifier rejected fixture administrator as a reader and required replacement credentials                                                                                                |
| Default-privilege inspection                                          | Deliberately adding a migrator default SELECT grant made verification fail; removing it restored success                                                                                |
| Independent approvals                                                 | Two approvals for client A plus one for client B inserted for one profile; revoking A's first row changed only that row/version                                                         |
| Profile relink                                                        | Profile UUID retained with a different Firebase UID; all approval UIDs/creation evidence retained their original values; zero approvals matched the new UID                             |
| Retirement with accepted work                                         | Actual permission-authority call returned Pending; all profile references remained                                                                                                      |
| Restart after settlement                                              | After the synthetic owner permit was explicitly marked settled, a new client/authority invocation completed the durable changes and released profile references                         |
| Cleanup isolation                                                     | DELETE profile failed with the restrictive FK before retirement; succeeded in a rolled-back transaction after settlement; three approval records and the deletion-audit record remained |
| Concurrent single-use SQL                                             | Two SQL sessions locked/redeemed one artifact; conditional consumption affected one row and zero rows respectively                                                                      |
| Expiry                                                                | Conditional consumption of the expired locked artifact affected zero rows                                                                                                               |
| Retained Auth sentinel                                                | Hash stayed `349ed349510546b31b712567cda38e77` across Users adapter/retirement activity                                                                                                 |
| Persistence rollback                                                  | New Users storage had no old registration; restoring the unchanged Auth client/credential read its old registration successfully without copying/deleting either store                  |

Review hardening was reproduced on the same synthetic database. A column-level
profile UPDATE grant on the runtime originally escaped the table-only check.
After the fix, both the verifier and runtime startup rejected it. Removing that
grant restored startup. An unsafe migrator default SELECT grant was also rejected
by role setup before migration, then removed. Runtime CREATE TEMP TABLE was denied.

These are manual SQL and direct module observations, not a coded MCP integration
suite or full HTTP/OAuth/client qualification. The retirement calls used the real
permission-authority implementation and database, with synthetic coordination
credentials and manually supplied positive settlement evidence. No Firebase,
provider, browser or application container was started. No automated database,
listener, process or image suite was added, in accordance with #10799.

Unit coverage at repository/handler boundaries covers immutable identity evidence,
independent grants, post-lock expiry, conditional/replayed consumption, overlapping
redemption, refresh replay markers, rotation/reapproval, withdrawal/restart and
profile retirement. The Users unit inventory includes existing verified-email
relink/concurrent reconciliation cases and profile lookup cases.

## Review correction: retirement after UID reuse

The initial retirement observation did not include a recreated Firebase UID on a
second profile. The review identified that historical approvals on a relinked
profile incorrectly sent that UID through account-wide retirement. Historical
cleanup now selects each approval by its connection ID, profile reference,
original UID and recorded Firebase creation identity. Only the actual deletion
target receives an account tombstone and a closed account gate.

Added unit cases for both the same account incarnation and a recreated UID on
another profile. The recreated-UID regression failed before the fix because it
observed tombstones for both the target and historical UIDs. Both cases now
preserve the other profile's approval and gates while historical accepted work
keeps cleanup pending, then release the historical reference after settlement
through a new authority invocation.

Repeated the recreated-UID scenario manually on PostgreSQL **13.23** in the existing
`users_issue_10778_populated` synthetic database. Used the production permission
authority and Users authorization client with a temporary login inheriting only
`agent10778_runtime`; the runtime-role check passed. The fixture administrator
created two new synthetic profiles and relinked the first. No Firebase or other
external provider participated.

- With an accepted historical permit, retirement returned `pending`. Only the
  deletion target was tombstoned. The recreated UID's account gate stayed open,
  its fresh approval stayed unchanged, and deleting the historical profile was
  denied by the restrictive FK.
- After explicitly recording synthetic owner settlement and replacing the client
  and authority, retirement returned `complete`. Historical references were
  released with their original UID and creation identity preserved. Deleting the
  synthetic historical profile succeeded. The second profile, fresh approval,
  refresh artifact and open connection gate remained unchanged.
- The temporary login was removed after observation. Existing fixture records and
  the retained Auth databases were left intact.

These are supplemental PG13 observations with controlled settlement evidence,
not PostgreSQL 16 or live Firebase qualification. The deferred checks below still
apply.

## Deferred feature checks

- Repeat the fresh/populated migration, role, concurrency and rollback observations
  on PostgreSQL 16. PG13 results do not clear this requirement.
- Actual production-image startup/shutdown and assembled authenticated SDK/HTTP
  registration, consent, refresh, MCP access and denial checks on an approved
  isolated host. The current pass builds bundles; it does not run an image.
- Service-level rollback to the pinned previous binary/issuer configuration. The
  persistence/client rollback above does not claim service/image rollback.
- Real Firebase account deletion/recreation, real providers and Claude/ChatGPT or
  browser qualification in #10565. Those behaviors have controlled unit coverage,
  not live-provider observations in this pass.
- Mike's #10583 Doppler references, restricted replacement reader credentials,
  actual environment ACL audit, approved provisioning and AWS staging setup.
- Shared preview activation, source retirement, release and production promotion
  remain outside this ticket. No deployment occurred.
