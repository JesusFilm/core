# Agent sign-in and consent

Implements first approval in [#10549](https://github.com/JesusFilm/core/issues/10549), under [#10157](https://github.com/JesusFilm/core/issues/10157). `api-auth` owns OAuth state and application grants in the separate auth logical database. It does not replace api-users. [Granted reads and restricted exchange](../api-mcp/GRANTED_READS.md) are implemented by #10573. [Personal connections and renewal](CONNECTIONS.md) are implemented by #10574. Withdrawal and account-change coordination remain with their implementing slices.

The pinned implementation is [oidc-provider 9.15.0](https://github.com/panva/node-oidc-provider/tree/v9.15.0). Development interactions and in-memory persistence are disabled. Supports pre-registered public web clients, public DCR and allowlisted CIMD draft-03. Requires PKCE S256 and exact redirects, binds the MCP resource audience, authenticates introspection and rotates refresh tokens. External clients receive opaque five-minute MCP tokens, never Firebase credentials.

## Hosting the authorization module

Issue #10777 extracts the existing authority as `createAuthorization` in
`src/authorization.ts`. The database, issuer/configuration, identity adapter and
eligibility adapter remain explicit inputs. Construction creates the provider
and its handler without opening a listener, accessing persistence, installing
signals or scheduling work.

A host mounts `authorization.handler` on its Node HTTP server at the existing
issuer paths. The original Host, origin, audience, internal-route authentication,
request context and provider callback checks still apply. This slice does not
relocate storage or change issuer URLs.

- Await `start()` before admitting traffic. It checks the restricted database
  role and environment binding, then runs startup cleanup and reconciliation.
  Concurrent calls share initialization. Failure releases owned provider
  resources; construct a new instance to retry.
- Schedule `maintain()` explicitly. Concurrent ticks on one instance share a
  pass. Across instances, existing database locks and conditional deletes
  coordinate effects; no process-local leader or grant store is introduced.
  A failed pass rejects and can be retried by the host.
- Call `stop(signal?)` to close admission and wait for initialization, admitted
  requests and maintenance before releasing provider resources. Repeated calls
  are safe. It never closes the injected database or the host's HTTP server.
  An aborted signal returns `false`, meaning work is still pending. It does not
  cancel or settle authoritative operations. Call `stop()` again to await actual
  completion before disconnecting persistence. Successful drain returns `true`.

`createRuntime` in `src/runtime.ts` remains the standalone compatibility host.
It uses this module, configures the existing HTTP server and owns the 60-second
maintenance schedule and ten-second transport/drain deadline. `index.ts` retains
port binding, process signals and database ownership. Shutdown reports pending
work if the deadline expires and keeps persistence available until it settles.
Liveness remains available while draining; readiness and new authorization
requests reject. Embedding hosts supply their own scheduling, signal and server
policies instead of calling `createRuntime`.

## Local startup

Use Node 24 and the repository pnpm toolchain. Reuse the approved development Firebase project, normal local gateway/Journeys services and Admin. No new project or emulator is needed. Start the existing backend with `pnpm dev:api` and Admin normally. Use the same hostname for Admin and issuer, such as `127.0.0.1`, for browser cookie site matching.

Create a separate auth logical database on the PostgreSQL sidecar. Never use the shared journeys database. For this issue use `auth_issue_10549` or a new issue-specific suffix.

1. As database administrator, execute [roles.sql](../../libs/prisma/auth/roles.sql) against auth only. Supply `migration_role`, `runtime_role`, `migration_password` and `runtime_password` as psql variables, using fresh external credentials.
2. Supply the migration-role URL as `PG_DATABASE_URL_AUTH_MIGRATION`, then run `pnpm exec nx prisma-migrate prisma-auth`.
3. As the migration role, execute [grants.sql](../../libs/prisma/auth/grants.sql), supplying `runtime_role`. Repeat after migrations introducing tables. Runtime gets DML on the auth tables, without DDL, ownership or access to Prisma's migration journal.
4. Remove the migration URL from the runtime environment. Supply the restricted role as `PG_DATABASE_URL_AUTH`. Startup/readiness reject elevated or owning roles and a database bound to a different issuer/environment.

Run `pnpm exec nx prisma-generate prisma-auth`, then `pnpm dev:mcp`. `Procfile.mcp` starts the separate issuer and MCP processes. The MCP launcher inherits only MCP settings and basic execution settings, excluding auth database, issuer and Firebase secrets. Supply configuration through the existing secrets workflow. Also set Admin's server-side `AUTH_ISSUER`.

| Setting                                                             | Purpose                                                                                                   |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `AUTH_ENVIRONMENT`                                                  | `local`, `stage` or `production`, each with separate state/credentials.                                   |
| `AUTH_ISSUER`                                                       | External origin, e.g. `http://127.0.0.1:4011`. No path/query/credentials.                                 |
| `AUTH_ADMIN_ORIGIN`                                                 | Exact browser origin, e.g. `http://127.0.0.1:4200`.                                                       |
| `AUTH_AUDIENCE`                                                     | Exact MCP URL, e.g. `http://127.0.0.1:4010/mcp`.                                                          |
| `AUTH_GATEWAY_URL`                                                  | Existing GraphQL gateway URL. Eligibility uses the owner's Firebase token.                                |
| `AUTH_FIREBASE_PROJECT_ID`                                          | Approved Firebase project for this environment.                                                           |
| `GOOGLE_APPLICATION_JSON`                                           | Existing Firebase service-account JSON with matching project.                                             |
| `PG_DATABASE_URL_AUTH`                                              | Restricted runtime URL. Stage/production require `sslmode=verify-full` and the trusted CA.                |
| `AUTH_JWKS`                                                         | Private signing JWK set with `kid`, `kty` and private key material.                                       |
| `AUTH_COOKIE_KEYS`                                                  | Comma-separated signing keys, at least 32 characters each, newest first.                                  |
| `AUTH_INTROSPECTION_CLIENT_ID` / `AUTH_INTROSPECTION_CLIENT_SECRET` | Dedicated confidential resource-server credentials, secret at least 32 characters.                        |
| `AUTH_CLIENTS`                                                      | JSON public registrations containing `client_id`, `client_name`, exact `redirect_uris`. Defaults to `[]`. |
| `AUTH_CIMD_ORIGINS`                                                 | Explicit trusted HTTPS metadata origins. Empty denies CIMD fetching. Excludes issuer/resource origins.    |
| `AUTH_HOST` / `AUTH_PORT`                                           | Bind address/port, default `127.0.0.1:4011`. Containers use `0.0.0.0`.                                    |
| `MCP_AUTH_MODE` / `MCP_PUBLIC_URL`                                  | Keep the baseline at `disabled`, or configure the granted-read participants documented above.             |

Stage/production require HTTPS. Their trusted ingress must preserve Host and overwrite forwarded transport headers. Browser identity never trusts forwarded user headers. Metadata fetches reject IP literals before connection and use a TLS agent whose DNS lookup rejects special-use addresses and connects using the validated results. Fetches have a 2.5-second timeout, no redirects and 16 KiB metadata / 8 KiB JWKS/sector limits. Public clients cannot register remote JWKS/sector/request URIs. DCR allows at most five HTTPS redirects and a 16 KiB body. Only local permits loopback HTTP callbacks.

`/health` reports process liveness. `/ready` checks the database, role and persisted environment binding. Firebase/gateway failure denies the affected request; readiness does not certify live sign-in. Retain previous signing/cookie keys during rotation. Promote code/migrations, never local identities, grants, clients or keys. Deployment owns backups and operational log retention.

## Dynamic consent and compatibility

Issue #10764 introduces `eligible-journeys`, policy version 1. Fresh approval
stores that policy on the consent review and connection, with an empty fixed ID
list. It covers current and future ordinary AI-enabled journeys under the
human's current Admin rights, including teams joined later. Approval can succeed
with no eligible journeys. View only remains a connection restriction. The page
explains future inclusion and live published edits, while making clear that this
version implements reads and private previews only. Content, history and media
operations deny for both dynamic access modes until their owning slices land.

The additive Auth migration preserves existing records as `fixed-journeys`,
version 1. They are never upgraded implicitly. Their unsupported credentials
cannot be hydrated or exchanged by this version; the owner can disconnect them
through the existing lifecycle and give fresh explicit approval. Dynamic
renewal/access-management changes remain unavailable pending #10765. Fresh
reconnect approval for an active matching dynamic connection preserves its
deadline and restrictions.

Apply the migration and generate the Auth client before starting the new issuer.
Deploy compatible Auth, MCP, gateway, Journeys and Admin participants together.
Restricted credentials use purpose `gateway-dynamic-read-v1`; older relays and
owners reject that purpose, rather than strip policy fields and reinterpret the
credential as a fixed grant. Unknown policy versions deny without deleting data.
Rolling back application code does not remove policy columns or authorize a
dynamic connection through old fixed-list paths.

The signed issuer interaction cookie binds the browser and verified identity as
before. One week remains the default, with day/week/month/year choices and a
server-calculated deadline reviewed before approval. Refresh rotates credentials
without extending consent. Introspection carries policy, policy version, mode,
connection identity and deadline, never an enumerated dynamic resource set.

Each single-journey request binds only its requested journey ID and exact input
hash. Discovery credentials contain no journey IDs. Journeys streams the current
eligible set in batches of 100, retaining at most the requested 50-item page,
with an explicit 100,000-item scan ceiling. Signed cursors bind actor, client,
connection/version, policy/version, mode, filters, page size and the owning
snapshot digest. Changed eligibility returns an authorized `REVISION_CONFLICT`
restart result with no entries or counts. Every page and buffered output repeats
current identity, terms, ACL, setting and gate checks. Private previews stay in
authenticated Admin with no-store responses and no visitor effects.

## Original fixed-consent implementation

The following describes the historical fixed-grant protocol. Its stored records
are preserved, but fresh approvals and protected access now use the dynamic
contract above.

The signed issuer interaction cookie binds the browser to `/interaction/:id`, which redirects to authenticated Admin `/agents/connect`. Existing sign-in, verification and terms flows preserve that return path. The page sends a fresh Firebase ID token. Server verification checks revocation, disabled/deleted/unverified accounts and original account creation time. Existing authenticated gateway profile and `adminJourneys` reads enforce current eligibility. Ordinary Read/Update ACL roles are identical; templates/deleted journeys are excluded and published journeys cannot receive editing consent.

Select up to 50 journeys and View only or draft editing. One week is preselected, with day/week/month/year choices. Calendar periods use UTC and clamp month ends/leap years. Review binds the chosen period to an immutable server deadline and single-use token valid for one minute. Approval uses that displayed deadline; waiting/use/refresh cannot extend it. Stale review requires another review. Final approval time is recorded separately. Denial is available before resource selection and issues no code/grant.

The issuer accepts the protected resource's `journeys:read` and `journeys:edit` scopes during standard SDK registration. Registration describes requested capabilities. Approval grants only the authorization request's scopes allowed by the selected mode, and records accepted and rejected Journey scopes in both provider consent namespaces. A read-only request offers View only and cannot approve editing through a crafted review. Refresh retains those restrictions. Explicit renewal copies the prior grant's encountered scopes; if an expired grant was already cleaned up, it creates an empty replacement pending a fresh explicit reconnect approval. Reconnect replaces credentials for the same logical connection and requested access. Access expansion requires the separate access-review approval.

Client/account bindings come from verified interaction state. Capture account/journey generations before eligibility reads; lock gates in code-point order, then the interaction row. After locks, check generations and current database time, consume the review once and persist application/OAuth grants atomically. No remote call runs inside that transaction. Later permission-change slices must coordinate every supported mutation through these gates before exposing data capabilities. This slice does not claim their Pending/Complete or private-output participants.

The adapter durably stores artifacts, expiry, consumption and grant associations. Client registrations have no time expiry, so an older registration remains available for newly approved consent. Tokens and interactions require explicit lifetimes. Registration management and registration access tokens are disabled. Conditional atomic consumption prevents duplicate redemption across issuers. Credential lookups consult the current grant and Firebase state, bound to original sign-in and account creation. Replay retires the OAuth grant. Access/refresh/code persistence checks current expiry after its grant row lock; refresh never moves consent expiry. Required authority unavailable fails closed.

Audit contains typed action/outcome, original event/expiry time and verified user/client/journey identifiers only. No content, headers, credentials or raw errors. Startup and minute-based cleanup remove expired artifacts/reviews and security events after their original 90-day window. No audit browser is exposed. Operational copies/backups need the deployment owner's retention configuration.

## Verify and build an image

MCP automated checks are unit-only under #10799. See [the unit command contract](../api-mcp/TESTING.md). Required local behavior, authorization, database, startup/image and rollback observations remain manual checks. Record unexecuted checks as pending; unit results do not qualify those behaviors.

```sh
pnpm exec nx run-many -t test-unit --projects=api-auth,journeys-admin
pnpm exec nx build api-auth
docker build -f apis/api-auth/Dockerfile -t journeys-auth:local .
```

Manually run the bundle/image with the documented local configuration, synthetic Firebase material and an issue-specific restricted database role. Record readiness, clean shutdown, image digest and architecture. Never claim image qualification from a compilation result.

## Browser qualification

Use approved development identities with verified email and accepted terms, and synthetic drafts owned by different identities. Start compatible Admin, issuer, MCP, gateway and owning services. Manually sign in from the OAuth redirect, review selected journeys and View/Edit mode, approve, exchange and rotate the resulting credentials. Verify that another signed-in identity cannot approve a tampered selection and that denial returns no authorization code. Keep credentials out of recordings and logs. The coded browser suite was removed under #10799. These observations remain pending until executed; later AWS and actual Claude/ChatGPT evidence keep their existing owners.
