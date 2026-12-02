# Agent authorization in API Users

API Users owns OAuth, consent, independently managed User AI Agent approvals and
protected supporting state in the Users logical database. The maintained
`oidc-provider` dependency stays with API Users. MCP receives opaque resource
tokens, never Firebase credentials or authority database/signing secrets.

The reusable module lives in `../src/authorization/authorization.ts` behind
`@core/agent-authorization`. Its config and identity entrypoints retain their
aliases. `createAuthorization` accepts the database, identity and eligibility
adapters explicitly. Construction creates no listener, persistence access,
signal handler or scheduled task.

API Users mounts its handler with separate public/private Host routing. The host
awaits `start()`, owns the single minute-based maintenance schedule and drains
accepted work through `stop()` before disconnecting storage. A transport deadline
does not settle authoritative work. Startup and readiness check role privileges,
persisted issuer/resource/environment binding and reconciliation. Current
permissions, View only, expiry, revocation, exact replay and retention continue
through the same implementation.

Follow [the host contract](../AUTHORIZATION.md),
[Users storage provisioning](../../../libs/prisma/users/AUTHORIZATION.md) and
[local startup](../../../mcps/next-steps/LOCAL_AUTHORIZATION.md). Public routes expose the
OAuth protocol, consent and owner connection management. Exchange, introspection,
permissions and operator commands use the explicit private Users address.

[Connections](CONNECTIONS.md), [permission settlement](PERMISSIONS.md) and
[withdrawal](WITHDRAWAL.md) describe the existing lifecycle contracts. Earlier
fixed-grant scenarios in those records do not override the current dynamic
eligibility policy. Units and manual observations are separate under #10799.

```sh
pnpm exec nx run-many -t test-unit --projects=api-users,mcp-next-steps
pnpm exec nx build api-users --configuration=production
```

The single Users test/coverage report includes authority source, including
untested source. No standalone runtime or retired Prisma client is needed.
See [retirement, historical artifacts and rollback](../AUTHORIZATION-RETIREMENT.md).
