# Standalone authority source retirement

Issue #10781, under #10153 and the API Users amendment in #10157. The verified
immediate predecessor is #10838 at
`900a9dba3180082dcbcf11a234c5ccd81964bcc8`, based on #10833 at
`576a58b081292d35372fe551921290d5d02bd013`. That stack includes #10815 at
`38c968a79b684f07fc1f28822b6afcfbb4b1c6ae` and the prerequisite joins through
#10777/#10765/#10764/#10763/#10794/#10761/#10799. Registry ownership, ready PR
state, holds, native dependencies and ancestry were checked before editing.
The final integration destination remains `feature/11-12-SC-journeys-mcp`, whose
verified tip was `d15d583dcd4931485589955c483c32adcc8446b5`.

## Inventory

| Before                                                                                                   | After                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api-auth` build, serve, start, lint, type-check, test, codecov, test-unit targets                       | Retired. Production/runtime and all surviving verification belong to API Users.                                                                   |
| Standalone index, runtime wrapper, Dockerfile and rollback process file                                  | Retired. Users owns the listener, signals, single maintenance interval and bounded drain.                                                         |
| Reusable `api-auth/src` modules and ten unit files                                                       | `api-users/src/authorization`. Existing `@core/agent-authorization` aliases point here in both TypeScript configs.                                |
| Standalone wrapper idempotent-shutdown unit                                                              | Retired with the wrapper. Surviving Users host units cover schedule ownership and idempotent shutdown.                                            |
| `prisma-auth` generation/migration/type-check project, package, config and client                        | Retired. Five Prisma projects remain; `prisma-users` generates the active adapter.                                                                |
| Dedicated Auth migrations, schema and grant/role SQL                                                     | Byte-preserved in `docs/history/standalone-auth`, with schema snapshot renamed `.prisma.txt`. No project/config discovers or applies them.        |
| Authority SDK test, provider type and pinned validation dependencies                                     | API Users dev dependencies. Maintained OAuth provider remains an API Users runtime dependency.                                                    |
| Auth coverage upload and unsharded main-workflow exception                                               | One Users coverage population in ordinary shards. Explicit MCP unit workflow runs Users once.                                                     |
| Auth docs and storage observations                                                                       | `api-users/authorization`; old wrapper README and reliability investigation are clearly marked historical.                                        |
| Release declaration version 1 with separate Auth image, DB, IAM role, secret participant and audit owner | Version 2 embeds authority in Users, records profile and authorization migration compatibility separately and scopes issuer credentials to Users. |

#10799 already removed the full-path runners, coverage verifier and dedicated
read/edit/operations/acceptance workflows before this slice. They are historical
scenario evidence, not missing suites to recreate. The current unit runner fails
on missing files, empty/incomplete execution, failed/skipped/todo cases or missing
reports. Users additionally requires a fresh JSON coverage report with execution
hits for every authority implementation file. Untested statements remain in the
denominator. Ordinary Users deletion/host checks and authority checks share one
report without importing historical full-path hits.

## Release and operator configuration

Version 2 declarations require `authority.host=api-users`,
`authority.storage=users-user-ai-agent-v1` and an explicit HTTPS `privateOrigin`
separate from public origins. Only MCP, Users, Gateway, Journeys and Media have
images; each image retains its own pinned revision/digest binding.
`databaseRevisions` and `readableDatabaseRevisions` require both `users` and
`usersAuthorization`. They describe separate migration streams in the same Users
logical database. Profile/authorization runtime and migration database role names
must all differ. Migration credentials cannot appear in runtime secrets.

`roles.users` replaces `roles.auth`; `users` is the authority secret participant
and `api-users` is the audit owner. Obsolete version 1 and mixed standalone fields
fail validation. No IAM, secret or database provisioning is implied by this format.
Environment separation, stage-scoped secret references, bounds, retention and
readable migration requirements remain enforced. See the version 2 example in
`tools/scripts/mcp-operations.stage.example.json`.

Operator status/recovery uses `AUTH_OPERATIONS_URL`, the explicit private Users
address from the [local endpoint matrix](../../mcps/next-steps/LOCAL_AUTHORIZATION.md).
Keep the operator credential scoped to Users and the protected operator workflow.
Public ingress must deny introspection, exchange, operations, permissions,
GraphQL and readiness. Source relocation changes no route, MCP tool, permission,
provider, retention window or product policy.

## Data and rollback boundary

This source retirement does not delete any database, record, secret value or
cloud resource. It does not replay historical Auth migrations into Users, change
an applied Users migration checksum, import stored grants or reset saved content.
Current approvals use `UserAIAgent` and supporting Users tables. Historical Auth
state remains intact and inert.

Normal rollback restores the immediate predecessor revision above and its
recorded Users/MCP images and exact matching configuration in a separate
checkout. It already hosts embedded Users authorization. Stop this invocation,
verify listeners closed, retain Users data/migrations, and start only one
compatible authority. Keep durable admission/effect stops closed during operator
recovery until accepted work settles. Check discovery, ordinary Users behavior,
private readiness, protected operations and saved content/history before
separately reopening access. No live rollback is authorized here.

A deliberate return to the earlier standalone topology needs separate approval
and #10780's historical rollback procedure at the pinned revision. Its immediate
wrapper uses the Users adapter. Returning to the original dedicated Auth store
instead requires the recorded older Auth-schema binary and matching original
configuration. Never point the standalone Auth adapter at Users, reverse Users
migrations, copy credentials between stores/issuers or silently reactivate a stale
grant. Preserve old images/configuration references in the approved secret
workflow; never paste credentials into GitHub evidence.

## Verification ownership

The implementing PR records unit enumeration/execution, source coverage,
generation, project discovery, builds, type checks and actual runtime observations.
#10780's observed Users discovery, registration, private denial/introspection,
operator status, MCP startup and host rollback are retained as predecessor
evidence. They did not establish fresh approval or saved-content rollback.

Use the required unit command and production builds, then the repository's
lint/fix and affected TypeScript gates. Actual images must start on an approved
Docker-capable host; this coding container receives no Docker socket. PG16,
Firebase/consent/real-client, full composition, two-connection management,
protected read/edit/history/replay, controlled Media and complete rollback checks
remain required when unexecuted. Record them under `Deferred feature checks`;
unit or bundle success does not complete them. #10565 owns real-client/release
qualification; #10583 owns AWS setup. No deployment or main/stage/production
promotion is authorized.

## Recorded branch observations

The coding pass used Node 24.22.3, pnpm 10.33.4, PostgreSQL 13.23 on the existing
loopback sidecar, task-owned Redis 7.0.15 on 16381 and nginx 1.22.1 on 14881.
Only `users_issue_10781` was created. Historical profile SQL ran under its own
migrator before the additive authorization SQL ran under a separate migrator.
This was disposable fixture preparation, not a Prisma migration-journal or PG16
acceptance claim. Restricted runtime/reader grants passed the existing verifier.
No old Auth database or shared journey state was opened or changed.

Production Users/MCP builds ran without cache and without either retired source
directory. The generated Users production bundle ran from a separate dependency
installation outside the monorepo, with separate restricted profile and authority
roles. Root frozen-lockfile installation passed; the local generated TypeScript hoist
link was corrected to root TypeScript 5.9.3 for Nx compiler-API consumers, while
explicit type checks retain the TypeScript 7 CLI. No tracked compiler version
changed. The isolated production install
used the generated package and the Dockerfile's non-frozen installation behavior.
No container image was run.

Private Users readiness and public discovery returned 200 with the configured
issuer. Authenticated private introspection returned 200 inactive for an invalid
token. Private unauthenticated exchange returned 403; public introspection,
exchange and GraphQL returned 404. A signed ordinary Users `__typename` GraphQL
request returned 200. A missing synthetic consent interaction returned 410; this
is a denial observation, not approved consent. The private operator CLI returned
aggregate status. MCP readiness and resource metadata returned 200 with that
public issuer. The former standalone port 4011 refused connections. No standalone
Auth process was started. Users and MCP both exited 0 after SIGTERM; MCP reported
no unresolved output. Task-owned proxy/Redis were stopped and fixture data retained.

An exact predecessor checkout executed its existing units with the same installed
dependencies and unchanged surviving generated clients. Before retirement, Auth
had 10 files/192 passing tests, Users 10/175, MCP 14/176. After retirement, Users
has 20/366 and MCP 14/178. All have zero failed/skipped/pending/todo cases. The
single removed case is `keeps the standalone wrapper scheduling and shutdown
idempotent`; the two added cases validate obsolete/mixed declarations and both
Users migration streams and per-image pins on rollback. No surviving unit case was
lost. All 14 moved authority implementation files have execution hits in Users
coverage. Users line/branch coverage is 59.44%/55.20%; MCP is 69.86%/70.21%.
The predecessor's separate Auth coverage was 64.39%/55.97% and Users was
48.95%/53.58%; these different source populations must not be compared as a
coverage increase. Predecessor MCP was 69.63%/69.96%.

Nx discovers 44 projects, with neither retired project present. All five surviving
Prisma generators, focused Users/MCP TypeScript checks, version 2 declaration
validation and offline rollback planning passed. The implementing PR adds the
final lint and affected-type gate results and lists every deferred feature check.
