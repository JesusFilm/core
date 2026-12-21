# Authorization in API Users

Issue #10779, part of #10153 and the #10157 API Users amendment. API Users owns
one HTTP listener on port 4002. The extracted authorization module supplies the
provider, handler, readiness, maintenance and trusted account-retirement boundary.
The standalone Auth wrapper remains available until #10780/#10781 complete cutover.
The three `@core/agent-authorization` entry points name its extracted handler,
configuration and identity adapters. Users allows only those scoped imports while
the rollback wrapper remains an Nx application; other module boundaries remain
enforced.

## Configuration

`USERS_AUTHORIZATION_ENABLED` accepts exactly `true` or `false` and defaults to
`false`. Disabled startup does not construct the provider, require authority-only
secrets or expose discovery. Existing GraphQL, email workers and transitional
HTTP account retirement remain available under their existing configuration.

Enabled startup requires:

- `USERS_AUTHORIZATION_PRIVATE_ORIGIN`: the private service origin. Its host
  (including any nondefault port) must differ from the public issuer host.
- The existing validated `AUTH_*` configuration from
  [the provider config](src/authorization/config.ts), including the public issuer,
  Admin origin, resource/audience, Firebase project, signing keys, cookie keys and
  distinct participant credentials. `AUTH_HOST`/`AUTH_PORT` belong only to the
  standalone wrapper; the embedded host uses Users port 4002.
- `PG_DATABASE_URL_USERS_AUTH`: the restricted authority credential from #10778.
  It must address the same host, port, logical database and schema as
  `PG_DATABASE_URL_USERS`, with a different role. Profiles and authority each use
  their own client. No Auth database or HTTP fallback is selected on failure.
- Existing Users configuration, including `GOOGLE_APPLICATION_JSON`,
  `GATEWAY_HMAC_SECRET` and isolated Redis for email workers. The Firebase service
  account project must match `AUTH_FIREBASE_PROJECT_ID`.

Keep `PG_DATABASE_URL_USERS_AUTH_MIGRATION` and `PG_DATABASE_URL_AUTH_MIGRATION`
out of the runtime. Follow [Users authorization provisioning](../../libs/prisma/users/AUTHORIZATION.md)
with the separate migration role **before** starting the enabled image. Its
entrypoint skips in-process migration when embedded authorization is enabled.
Normal Users migrations and authorization migrations belong to that provisioning
phase; do not grant DDL or ownership to either runtime to make startup succeed.
Disabled images retain the existing migration entrypoint.

Startup checks the authority's effective role, object privileges, database binding
and durable reconciliation before listening. Private readiness checks both profile
storage and authority binding on every request. An authority outage denies its
work and readiness; ordinary GraphQL keeps its existing semantics and protections.

## Route, method, host and authentication matrix

The source allowlist is [authorizationRoutes.ts](src/authorizationRoutes.ts).
All paths are exact matches, with the indicated bounded identifier segments.
Unknown paths return 404; recognized paths with unsupported methods return 405.
Ambiguous encoded paths, dot segments, duplicate slashes, backslashes and
absolute-form targets are rejected before dispatch. `Forwarded` and
`X-Forwarded-Host` are rejected. They cannot supply identity or choose a route.

| Entry         | Paths                                                                                                                   | Methods               | Authentication / checks                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Public issuer | `/.well-known/openid-configuration`, `/.well-known/oauth-authorization-server`, `/jwks`                                 | GET                   | Public protocol metadata; configured raw Host and allowed Origin                                                                           |
| Public issuer | `/auth`, `/auth/:uid`                                                                                                   | GET, POST             | Registered redirect/resource, PKCE and provider cookies                                                                                    |
| Public issuer | `/reg`                                                                                                                  | POST                  | Existing bounded public-client registration policy                                                                                         |
| Public issuer | `/token`                                                                                                                | POST                  | Authorization code + PKCE or refresh credential, exact client/resource binding                                                             |
| Public issuer | `/interaction/:uid`                                                                                                     | GET                   | Provider interaction cookie; redirects to configured Admin                                                                                 |
| Public issuer | `/interaction/:uid/{details,review,decision}`                                                                           | POST, OPTIONS         | Exact Admin Origin; authenticated Firebase identity; interaction cookie; review/decision CSRF and binding                                  |
| Public issuer | `/connections`, `/connections/:id/{review,approve,access-options,access-review,access-approve,disconnect,members,name}` | POST, OPTIONS         | Exact Admin Origin; owner Firebase identity; management cookie and CSRF where required                                                     |
| Public issuer | `/connection-completion`                                                                                                | POST                  | No browser Origin; exchanged OAuth access token bound to the configured resource, account and connection; successful MCP journey-list read |
| Public issuer | `/connections/completion`                                                                                               | POST, OPTIONS         | Exact Admin Origin; owner Firebase identity, management cookie and CSRF; atomically consumes fresh account-bound completion receipts       |
| Private Users | `/graphql`                                                                                                              | Existing Yoga methods | Existing gateway HMAC, forwarded JWT, interop and resolver authorization                                                                   |
| Private Users | `/health`, `/.well-known/apollo/server-health`                                                                          | GET                   | Private ingress; liveness / combined readiness                                                                                             |
| Private Users | `/token/introspection`                                                                                                  | POST                  | Existing dedicated introspection client credential                                                                                         |
| Private Users | `/internal/permissions/{begin,status,complete,retire-account}`                                                          | POST                  | Existing owner-specific service credential; no browser Origin                                                                              |
| Private Users | `/internal/reads/{authenticate,media-check,purge-complete,connections,exchange,fence,prepare,accept,settle,deny}`       | POST                  | Existing participant credential and signed/bound request checks; no browser Origin                                                         |
| Private Users | `/internal/reads/media-jobs/{lifecycle,prepare,settle,accept,deny}`                                                     | POST                  | Existing Media participant credential and authority checks; no browser Origin                                                              |
| Private Users | `/internal/operations`                                                                                                  | POST                  | Existing operations credential; no browser Origin                                                                                          |

### Browser consent

OAuth discovery advertises `AUTH_ADMIN_ORIGIN/api/agent-oauth/auth` for browser
authorization. Journeys Admin relays the browser's authorization, interaction,
and resume requests to the existing issuer, so the signed interaction cookies
are first-party to the consent page. The relay preserves their `SameSite=Lax`,
HttpOnly and Secure attributes and scopes their paths to the OAuth routes.
API Users still validates the exact Admin origin, Firebase identity, interaction,
CSRF token and reviewed decision. The issuer, registration, token and JWKS URLs
are unchanged.

Deploy Journeys Admin (with its existing `MCP_ISSUER_URL`) and API Users together.
Make the Admin API routes available before API Users advertises them. After the
rollout, start a fresh client authorization and verify that review and approval
return to the native callback, then check `journeys_list` with the selected access.

### Native clients and metadata documents

Public native clients can register HTTP callbacks on `127.0.0.1`, `[::1]`,
or `localhost`. Only the port may vary from the registered HTTP loopback
redirect at authorization time. Any redirect supplied during token exchange
must match the original authorization request. Other redirects continue to require exact
matches, and the provider requires PKCE and the configured resource.

CIMD discovery is enabled only when `AUTH_CIMD_ORIGINS` contains an allowlist.
In the API Users staging Doppler config (`api-users / stg`), use the
comma-separated string `https://chatgpt.com,https://claude.ai` for Codex
and Claude Code. Use origins without trailing slashes or document paths.
Apply the staging Terraform configuration so ECS receives the optional
setting from SSM, then deploy or restart API Users with that task definition.
Verify the issuer can fetch both documents, and complete the regular Admin
approval from each client before calling `journeys_list`.

Connection list entries include nullable `clientName` and `displayName` fields.
`clientName` comes from the issuer provider's registered client metadata. Missing,
unavailable, blank or unusable metadata yields null. Admin displays the owner
override first, then the client name, then `Agent connection` with the first eight
characters of the connection ID. Both names are plain text, and full connection
and client IDs remain in Connection details.

`POST /connections/:id/name` takes the existing `csrf`, `clientId` and
`expectedVersion` binding plus either `{ operation: 'rename', name: string }` or
`{ operation: 'reset' }`. Rename trims and NFC-normalizes the input, allows 1 to
120 UTF-16 code units and rejects control/format characters. Reset clears the
nullable per-row override. Both operations require the current signed-in owner,
environment, account incarnation and management session. The row lock rechecks
those bindings, the grant version, revocation, pending changes and session expiry.
Only `displayName` changes. Grant versions bind credentials, so naming preserves
the version, grant, expiry, access and history. Existing rows need no backfill.
Concurrent naming requests use the last committed label; each still checks the
current grant version. Naming audit records contain identifiers, not labels.

Internal routes, introspection, GraphQL and readiness return 404 on the public
issuer even with valid service credentials. Public protocol routes are unavailable
through the private host. Origin preflight is admitted only for the named Admin
interaction/connection paths. The provider retains its issuer/resource/environment,
redirect, cookie, CSRF and signing/cookie-key rotation behavior.

A Host header is routing input, not evidence of a private caller. The backend must
be reachable only by the approved public allowlist proxy and private ingress.
[authorization.nginx.conf.template](authorization.nginx.conf.template) is the
locally exercised allowlist fixture: port 14879 exposes only public routes and
port 14880 binds private routes to loopback. Render only
`AUTH_PUBLIC_HOSTNAME` (no port), `AUTH_PUBLIC_HOST` and `USERS_PRIVATE_HOST` with an
explicit envsubst variable allowlist so nginx's `$scheme` and `$request_method`
remain intact. Deployment owner #10583 must adapt upstreams/listeners, terminate
TLS at the trusted ingress, set the forwarded scheme from that listener, and
apply private network policy. No AWS ingress is applied by this ticket.

MCP uses `MCP_ISSUER_URL` for public discovery and issuer identity, and
`MCP_AUTHORITY_URL` for private authenticate/exchange/fence transport. Granted-read configuration requires both settings explicitly. Embedded configuration
uses the private service origin; standalone rollback must explicitly select its
trusted transport endpoint. No private transport is inferred from discovery. Existing Journeys/Media
`MCP_READ_AUTHORITY_URL` settings also point there. Their `MCP_READ_ISSUER` remains
the public issuer. See [the #10780 local cutover workflow](../../mcps/next-steps/LOCAL_AUTHORIZATION.md).

## Lifecycle and account retirement

The Users host schedules one maintenance interval and owns worker/leader cleanup,
listener closure and database disconnection. The leader accepts host-owned cleanup
instead of installing competing process-exit handlers. Closing prevents late worker
startup, cancels schedules and releases connections; Redis lock release has a
five-second bound. Email work keeps its existing queue and leader selection.

Authority admission is capped at 32 active operations, including trusted account
retirement. Transport closure does not release admission while underlying work is
still running. The listener caps connections at 128 and request/header receipt at
10 seconds. Protocol responses have a 10-second transport deadline; the provider
retains its route-specific body and database limits. Shutdown stops admission,
closes transports within 10 seconds and drains accepted work. If durable work
remains, shutdown reports Pending and retains persistence until it settles; a
transport deadline cannot invent a successful settlement.

The host binds the extracted trusted retirement operation before listening.
Deletion uses that explicit dependency whenever embedded authorization is enabled;
it never calls its own HTTP endpoint or falls back to standalone Auth. The same
retirement implementation validates the Firebase UID, closes durable gates,
revokes connections and preserves Pending/Complete, retry and profile-FK ordering.
The transitional HTTP adapter still uses owner credentials in the standalone
wrapper. Ordinary profile reconciliation keeps the #10778 immutable UID/account
creation binding; relinking a profile does not transfer approvals.

## Reproduce isolated startup and image qualification

Use Node 24.22.3 and pnpm 10.33.4. Generate participants with `DISABLE_ERD=true`.
Populate only issue-specific disposable Users/Journeys databases and dedicated
restricted roles; use isolated Redis. Do not reuse preview accounts or stores.

```sh
pnpm install --frozen-lockfile
DISABLE_ERD=true pnpm exec nx run-many -t prisma-generate --all
pnpm exec nx run-many -t test-unit --projects=api-users,mcp-next-steps
pnpm exec nx build api-users --configuration=production
```

The production output includes the provider runtime dependencies. An isolated host
can install that output's production dependencies as the Dockerfile does, then
start `node dist/apps/api-users/main.js` with the configuration above. Repeat with
`USERS_AUTHORIZATION_ENABLED=false`, omitting all authority-only keys. The root
frozen install and generated production-package install are separate steps.

The API Users image sets `NODE_EXTRA_CA_CERTS` before Node starts so the
authorization PostgreSQL client can verify the RDS server with
`sslmode=verify-full`. The image includes the checked-in
`certificates/aws-rds-us-east-2.pem` with the public roots for the Users database
region. For a root rotation, refresh this file from the
[official AWS RDS us-east-2 bundle](https://truststore.pki.rds.amazonaws.com/us-east-2/us-east-2-bundle.pem),
rebuild the image, and verify the authorization connection inside the staging VPC
before enabling MCP.

On an approved Docker-capable host, after separate migration/grant verification:

```sh
docker build -f apis/api-users/Dockerfile -t journeys-mcp-users:issue-10779 .
docker run --rm --name journeys-mcp-users-10779 \
  --network issue-10779-isolated \
  --env-file /approved/issue-10779/users-enabled.env \
  -p 127.0.0.1:14002:4002 journeys-mcp-users:issue-10779
```

Use an existing approved isolated Docker network containing the disposable
PostgreSQL/Redis services. Configure database hosts accordingly; both Users
credentials must identify the same database endpoint. For this port mapping,
local issuer `http://localhost:14002` and private origin
`http://127.0.0.1:14002` remain distinct. Stage/production require the existing
HTTPS and database TLS policy. Repeat the command with `users-disabled.env`, then
check termination and failed enabled configuration. Do not mount a host Docker
socket into the coding container. Actual Alpine-image startup is pending until
this command runs there; a Webpack build or Linux host start does not establish it.

Rollback stops the embedded instance and restores the pinned standalone binary,
previous issuer/configuration and participant URLs. Keep both stores intact and
require fresh approval for this topology. Do not copy grants, reverse migrations,
delete history or broaden database roles. Source removal remains #10781.
