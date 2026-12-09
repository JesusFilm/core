# Local API Users cutover

Issue #10780, part of #10153 and the #10157 API Users amendment. The integration
branch is `feature/11-12-SC-journeys-mcp`. The verified immediate parent is
`phoebe/sc-issue-10779` at `576a58b081292d35372fe551921290d5d02bd013`.

`pnpm dev:api` still starts the normal APIs, including one Users and one Media,
and the gateway schema watcher. `pnpm dev:mcp` now starts MCP only. Enable the
embedded authority in that existing Users process. Do not start Auth alongside it.
The isolated profile launcher below composes every entry in those two process
files, including Analytics and the watcher. It does not replace the normal API
composition with a reduced preview. Admin remains a separate normal app process.

## Prepare isolated services and stores

Use the repository's Node engine and pinned pnpm. Provision only disposable
`<domain>_issue_10780` databases, or a fresh numbered suffix if a previous attempt
has drift. Never reset a database or use a shared preview account/store. PostgreSQL
16 is the acceptance baseline. Use a dedicated loopback Redis port such as 16380,
with no existing queues, for Users, Journeys, Media and Languages workers.

```sh
pnpm install --frozen-lockfile
DISABLE_ERD=true pnpm exec nx run-many -t prisma-generate --all
```

Apply normal domain migrations with their existing migrators. Analytics uses its
existing externally managed schema, not an invented Prisma migration history.
Follow [Users provisioning](../../libs/prisma/users/AUTHORIZATION.md#provisioning-order)
for existing Users migrations, reader-role inventory, separate authorization
migrator, generated additive migration, grants and verification. All credential
values come from the approved secret workflow. `PG_DATABASE_URL_USERS_AUTH` must
be a restricted role in the same logical database/schema/endpoint as the profile
credential, with a different username. Migration credentials never enter runtime
profiles. Do not copy old Auth grants, registrations, artifacts or environment
bindings into Users. Retain the old Auth database unchanged.

The same full normal services require their ordinary development settings, such
as Firebase, gateway HMAC, worker and Media configuration. Obtain those through
existing approved projects. Missing Firebase accounts are a deferred real-identity
check, not permission to use live users or disable authorization. Controlled
identity/provider observations must name the controlled participants.

## Admin onboarding configuration

The isolated profile launcher passes `MCP_PUBLIC_URL` from `mcp-next-steps.env`
to the Admin process, including custom loopback forwards. Configure the reachable
endpoint there and keep it matched to Users' `AUTH_AUDIENCE`. Do not duplicate
the address in `journeys-admin.env`. Keep `MCP_ISSUER_URL` pointed at the separate
public OAuth issuer. Outside the profile launcher, Admin uses its environment's
server-side `MCP_PUBLIC_URL`. Only the validated public resource URL and issuer
origin are passed to the browser. HTTPS is required except for loopback
development URLs.

Missing endpoints do not hide the banner, Add an agent or setup instructions.
An unavailable connection status opens the setup guide. Copy actions report a
missing server URL in the guide, and connection actions report an unavailable
issuer without sending a request. Account, rollout and banner dismissal rules
still apply.

The server evaluates the signed-in user's `nextstepsMcp` flag. Missing or unavailable values disable onboarding and first-connect consent; existing connection management remains available. Branch unit tests use controlled flag values and `https://mcp.example/mcp` as a fixture endpoint. Siyang owns the real development/staging flag, production off default and empty allowlist checks in #10928 and the environment handoff in #10583.

## Controlled callback and Connected agents

For #10934, use the checked-in local client after starting the normal local
participants above. Open Connected agents in Admin first. Configure only the
three public endpoints matching those participants, then run:

```sh
MCP_ISSUER_URL=http://localhost:14879 \
MCP_PUBLIC_URL=http://127.0.0.1:4010/mcp \
JOURNEYS_ADMIN_URL=http://localhost:4201 \
node tools/scripts/mcp-connect.mjs
```

This client registers an ephemeral loopback callback with the ordinary issuer.
Open its authorization link locally, sign in and explicitly approve View only.
The callback checks state and the ten-minute setup lifetime, then exchanges the
code using its saved PKCE verifier and registered redirect URI. It submits the
exchanged credential directly to the issuer's completion endpoint. Users verifies
the credential and performs `journeys_list` against the configured MCP resource,
including the normal gateway, owner and output checks. Only a successful read
records a completion receipt. The callback then returns HTTP 303 to the configured
Admin `/agents`, with no code, state, token or redirect parameter in that URL.

Admin reads pending receipts using the signed-in account, management cookie and
CSRF. Receipts bind the account creation, connection, client, grant and version;
they are eligible for display for ten minutes and are consumed atomically once.
Consumed records remain until grant expiry to reject repeated completion calls.
Admin refreshes the list, loads later pages if necessary, then atomically
acknowledges matching Active connections and announces `Agent connected`. A
failed list refresh leaves the receipt available for retry; an abandoned page
effect does not acknowledge it. A normal refresh, an
Active row written at consent, or a caller-supplied URL flag cannot create success.

Denial returns 403, expired setup 410, invalid state 400, and failed exchange or
read verification 502, all without a success redirect. The helper registers only
loopback callbacks and is intended for the local environment. Do not retain its
authorization link, callback URL, code, state or exchanged credential in evidence.
Record only commit, participant versions, synthetic account alias, outcome and
the clean Admin destination. Registration and connections remain ordinary account
data; disconnect the disposable test connection using its normal confirmation.

For a client-owned callback, finish in that client, return to the original
Connected agents tab, close the guide and use Refresh connections. That flow
retains the client's completion page. Without a verified receipt it lists the
connection without a success toast. No issuer consent continuation or registered
callback is overridden.

The coded checks use controlled token/identity/database/HTTP responses and the
in-memory MCP handler. Actual Admin/Firebase/issuer/gateway/owner OAuth handoff,
client-owned return, desktop/mobile keyboard and focus behavior, denial/expiry,
and real ChatGPT/Claude checks remain unexecuted feature acceptance checks.

## Endpoint and credential matrix

This example uses an allowlisted public issuer proxy on loopback port 14879 and
the private Users listener on 4002. Both addresses are reachable from the local
browser machine. A remote browser needs its own approved reachable HTTPS ingress;
its loopback is not this VM. Never substitute a service-only DNS name into consent.

| Consumer                                              | Setting and purpose                                                                                 | Local endpoint / binding                                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Users authority                                       | `USERS_AUTHORIZATION_ENABLED=true`, `USERS_AUTHORIZATION_PRIVATE_ORIGIN`                            | Private `http://127.0.0.1:4002`, one existing Users listener                                                                                               |
| Users authority                                       | `AUTH_ISSUER`, OAuth identity and discovery                                                         | Public `http://localhost:14879`                                                                                                                            |
| Users authority                                       | `AUTH_ADMIN_ORIGIN`, exact browser Origin and consent redirect                                      | `http://localhost:4201`                                                                                                                                    |
| Users authority                                       | `AUTH_AUDIENCE`, external OAuth resource                                                            | `http://127.0.0.1:4010/mcp`                                                                                                                                |
| Users authority                                       | `AUTH_GATEWAY_URL`, eligibility; `AUTH_READ_GATEWAY_AUDIENCE`, signed participant audience          | `http://127.0.0.1:4000`, `http://127.0.0.1:4000/mcp/reads`                                                                                                 |
| MCP                                                   | `MCP_ISSUER_URL`, public discovery and challenge                                                    | Same public issuer                                                                                                                                         |
| MCP                                                   | `MCP_AUTHORITY_URL`, required private exchange and fence transport                                  | Same private Users origin, never derived from discovery                                                                                                    |
| MCP                                                   | `MCP_PUBLIC_URL`, `MCP_GATEWAY_URL`                                                                 | External resource and existing Gateway above                                                                                                               |
| Gateway                                               | `MCP_READ_OWNER_URL`, authenticated owning read/edit/history relay                                  | `http://127.0.0.1:4004/mcp/reads`                                                                                                                          |
| Gateway, Journeys, Media and configured MCP authoring | `MCP_READ_ISSUER`, `MCP_READ_GATEWAY_AUDIENCE`, `MCP_READ_ENVIRONMENT=local`, `MCP_READ_PUBLIC_KEY` | Public issuer, internal audience, matching public RSA JWK. No private key fields                                                                           |
| Journeys                                              | `MCP_READ_AUTHORITY_URL`, permit and permission callbacks                                           | Private Users origin                                                                                                                                       |
| Journeys                                              | `MCP_AUTHORING_AUTHORITY_URL`, authenticated authoring decision callback                            | `http://127.0.0.1:4010/internal/authoring/decision`, equal to MCP's `MCP_AUTHORING_INTERNAL_URL`                                                           |
| Journeys                                              | `MCP_MEDIA_OWNER_URL`, signed Media participant requests                                            | `http://127.0.0.1:4005/mcp/media-sources`                                                                                                                  |
| Media                                                 | `MCP_READ_AUTHORITY_URL`, permission and job authority                                              | Private Users origin, same public trust binding                                                                                                            |
| Media file uploads                                    | Ordinary Gateway-to-Media GraphQL and private Users upload authorization                            | #10957 requires no public Media upload ingress or `MCP_MEDIA_INGRESS_URL`. See [the upload contract](../../apis/api-media/README.mcp-image-upload.md).     |
| Admin server props                                    | `MCP_ISSUER_URL`, consent and connection management                                                 | Public issuer only. Missing/invalid configuration leaves management readable; consent requires a valid issuer. A conflicting old `AUTH_ISSUER` is rejected |
| Admin server props                                    | `MCP_PUBLIC_URL`, full public MCP resource endpoint for onboarding                                  | Passed from the MCP profile by the local launcher; missing or invalid settings leave setup readable and report errors on use                               |
| Users deletion                                        | Host-bound retirement operation                                                                     | Direct embedded call. Omit legacy `MCP_ACCOUNT_AUTHORITY_URL` and `MCP_ACCOUNT_AUTHORITY_SECRET`                                                           |
| Operator CLI                                          | `AUTH_OPERATIONS_URL`, authenticated operations transport                                           | Private Users origin. No fallback to `AUTH_ISSUER`                                                                                                         |

Keep the [#10779 route and credential contract](../../apis/api-users/AUTHORIZATION.md)
unchanged. Only protocol/consent/owner-management routes are public. Internal
exchange/fence/permissions/operations, introspection, GraphQL and readiness are
private. Configure each distinct service credential to match its counterpart:
MCP exchange, Journeys reads, Journeys permissions, Media reads, Media permissions,
introspection and operator controls. Users keeps its separate retirement credential
in authority configuration for the transitional protocol, although embedded
account deletion calls it directly. Gateway-to-Journeys and Journeys-to-Media
transport credentials are independent of these authority credentials.

MCP's shell launcher still allows only `MCP_*`, trusted Firebase targeting JSON
and basic process-path variables. Do not give it database URLs, issuer private
keys, cookies, provider secrets or migration credentials. Admin receives only its
public issuer prop, never a copy of the authority environment. Set the same
nonempty, unpadded gateway HMAC in all normal APIs, including Analytics, separately
from MCP credentials. The Firebase service-account project in Users must match
`AUTH_FIREBASE_PROJECT_ID`.

## Configure, start, check and stop

Create an external private profile directory, mode 700, with mode 600 files:
`api-users.env`, `mcp-next-steps.env`, `api-gateway.env`, `api-journeys.env`,
`api-media.env`, `api-languages.env`, `api-analytics.env`, `journeys-admin.env`.
Use dotenv syntax and quoted single-line JSON. Each runtime profile contains only
that participant's settings and approved credentials. No `api-auth.env` is loaded.
All database names share the same issue suffix. Do not set `SKIP_ENV_VALIDATION`,
`NODE_ENV=test`, old `AUTH_HOST`/`AUTH_PORT` on Users, or migration URLs. Local APIs
and MCP default to `127.0.0.1`; deployed production APIs retain their container
bind. The local checker rejects a public bind override.

Configure the issuer allowlist proxy before the check. Render
[the nginx fixture](../../apis/api-users/authorization.nginx.conf.template) into a private
nginx `http` context with its own PID/log/temp paths. Substitute only
`AUTH_PUBLIC_HOSTNAME=localhost`, `AUTH_PUBLIC_HOST=localhost:14879` and
`USERS_PRIVATE_HOST=127.0.0.1:4002`. Use envsubst's explicit variable allowlist,
leaving nginx variables intact. Both fixture listeners now bind loopback.
A standalone local nginx configuration can include the rendered routes as follows.
Use an existing approved nginx binary and create these task-owned paths first.
Run it in a separate foreground terminal and stop it with Ctrl-C.

```sh
mkdir -p /approved/issue-10780/nginx/client /approved/issue-10780/nginx/proxy
mkdir -p /approved/issue-10780/nginx/fastcgi /approved/issue-10780/nginx/scgi /approved/issue-10780/nginx/uwsgi
AUTH_PUBLIC_HOSTNAME=localhost AUTH_PUBLIC_HOST=localhost:14879 USERS_PRIVATE_HOST=127.0.0.1:4002 \
  envsubst '$AUTH_PUBLIC_HOSTNAME $AUTH_PUBLIC_HOST $USERS_PRIVATE_HOST' \
  < apis/api-users/authorization.nginx.conf.template > /approved/issue-10780/nginx/routes.conf
cat > /approved/issue-10780/nginx/nginx.conf <<'NGINX'
pid /approved/issue-10780/nginx/nginx.pid;
error_log /approved/issue-10780/nginx/error.log;
events {}
http {
  access_log off;
  client_body_temp_path /approved/issue-10780/nginx/client;
  proxy_temp_path /approved/issue-10780/nginx/proxy;
  fastcgi_temp_path /approved/issue-10780/nginx/fastcgi;
  scgi_temp_path /approved/issue-10780/nginx/scgi;
  uwsgi_temp_path /approved/issue-10780/nginx/uwsgi;
  include /approved/issue-10780/nginx/routes.conf;
}
NGINX
nginx -c /approved/issue-10780/nginx/nginx.conf -g 'daemon off;'
```

The optional private proxy port 14880 forwards to 4002; this profile contacts
4002 directly. Start/stop only this task-owned proxy, never shared ingress.

```sh
pnpm mcp:local validate /approved/issue-10780/profiles
pnpm mcp:local start /approved/issue-10780/profiles
```

The launcher refuses occupied normal API/MCP ports and the legacy Auth port 4011.
It runs database catalog and isolated Redis checks first, never migrations or
resets. In a separate terminal start Admin with its own validated profile:

```sh
pnpm mcp:local service /approved/issue-10780/profiles journeys-admin
```

For development environments that already supply per-project secrets, the normal
equivalent is `pnpm dev:api` plus `pnpm dev:mcp`, with the same matrix. Do not also
run `mcp:local start`, which would duplicate their listeners.

```sh
pnpm mcp:local preflight /approved/issue-10780/profiles
curl --fail http://127.0.0.1:4002/.well-known/apollo/server-health
curl --fail http://127.0.0.1:4010/ready
curl --fail http://localhost:14879/.well-known/oauth-authorization-server
```

Preflight verifies catalog placement of `UserAIAgent` and supporting permit state,
private readiness, canonical discovery, public denial of internal operations,
exchange, introspection and GraphQL, plus refusal at the former standalone port.
It reports Media configuration/reachability separately. Fixed diagnostics contain
no endpoint, credential or raw exception. Port refusal alone is not proof of the
absence of every possible Auth process: inspect the invocation's process list as
well and record one Users authority with no Auth command. Readiness also enforces
the runtime role and persisted issuer/resource/environment binding.

Stop the foreground launcher and Admin with Ctrl-C or SIGTERM. Each supervisor
forwards SIGTERM only to its own process group and escalates after 30 seconds.
Composed service wrappers and their workers inherit the launcher's group, so
its SIGKILL reaches surviving workers directly even if a wrapper receives SIGTERM
late or has already exited. A standalone `service` invocation such as Admin
creates and supervises its own group.
A closed pnpm child does not complete shutdown while that group still exists.
The supervisor checks group exit and reports failure if the group remains after
SIGKILL at the deadline, or if the child has not closed.
Do not use broad `pkill`, shared Compose shutdown, or preview service-manager
commands. Stop the task-owned proxy and Redis by their own invocation/PID. Retain
all databases and saved content for readback and recovery evidence.

## Fresh approvals and capability checks

Register the standard SDK client at the public issuer, with its exact callback
and resource. Remove the client's old local token selection through its own
connection settings, then explicitly approve a new connection at Admin
`/agents/connect`. Existing Users profiles retain their UUID and Firebase UID
semantics. Old Auth approvals are not imported or accepted under the new binding.

Use two independent approvals for the same user. Record separate connection,
grant/history identities, modes and expiry. Check dynamic discovery, a current
read, supported edit, exact operation retry, history, undo and redo. Renew one,
reduce it to View only, then disconnect it. Read back the other connection's
content/history and verify that it stays usable. Check stale issuer, audience,
environment, keys, rights and expired/revoked grants deny without releasing data
or changing content. Preserve registration, consent recovery and empty-invitation
unit regression cases; relocation is not their fix.

Enable `MCP_READS_ENABLED=true` on Gateway, Journeys and Users. Enable
`MCP_EDITS_ENABLED=true` on Journeys and configure existing MCP authoring decisions
when checking implemented edits. Preserve the existing targeting configuration
and all merged tools. Missing optional capability configuration remains denied.

For content-only checks, set `MCP_MEDIA_ENABLED=false` in both Journeys and Media,
with upload/generation/video flags off. Keep the normal Media service for Admin.
Then enable source selection in both participants and use controlled library and
Unsplash adapters. Verify accurate disabled/unavailable/configured discovery,
source attachment and history, denial for foreign/unready sources and continued
content-only work through participant loss/recovery. For direct-provider uploads,
follow [the Media setup](LOCAL_MEDIA.md) and
[the upload contract](../../apis/api-media/README.mcp-image-upload.md). The local launcher
checks direct-upload configuration without provisioning staging storage. Keep
existing job, provider and public ingress bindings for applicable controlled
observations. Upload, fallback and generation checks remain pending until their
results are recorded.

## Rollback after source retirement

Restore the pinned pre-cleanup revision `900a9dba3180082dcbcf11a234c5ccd81964bcc8`
and its recorded Users/MCP images and matching configuration in an isolated
checkout. That immediate predecessor runs the same embedded Users authority.
Keep Users data, applied migration checksums and old Auth storage intact. Stop
this invocation before starting its predecessor; only one authority may run.

The earlier standalone rollback procedure is preserved in that revision's
`LOCAL_AUTHORIZATION.md` and `Procfile.mcp-rollback`. It requires fresh approval
for that deliberate topology change. Its retained wrapper uses the Users adapter;
a return to the original Auth database instead needs the recorded older
Auth-schema binary and its original configuration. Never point the standalone
Auth adapter at Users, copy grants or keys, or reactivate an old grant implicitly.
No live rollback is authorized by #10781. See [the retirement inventory](../../apis/api-users/AUTHORIZATION-RETIREMENT.md).

## Verification and deferred feature checks

Run the owning units, then the repository lint/fix and affected type gates:

```sh
pnpm exec nx run-many -t test-unit --projects=api-users,mcp-next-steps,api-journeys,api-gateway,api-media,journeys-admin
pnpm exec nx build api-users --configuration=production
pnpm exec nx build mcp-next-steps
```

#10799 removed the former full-path runners and reports. They are scenario
references, not commands to resurrect or move. The units exercise individual
configuration, callback/authority wiring, capability projection, permission and
Media availability boundaries, plus mocked process signals and topology probes.
They do not start listeners, databases, browsers or containers.

Record actual branch commands, tested head/base, controlled participants, results
and unexecuted observations in the implementation PR. Full normal-service startup,
SDK approval/read/edit/history/management with two connections, PostgreSQL 16
role/isolation and sentinel checks, controlled Media, service loss/recovery,
shutdown and both rollback routes require actual observations. Unit success does
not clear them. Browser/Firebase/provider/Claude/ChatGPT qualification belongs to
#10565; AWS ingress, readers and secrets to #10583. Image startup runs only on an
approved Docker-capable host. The coding container receives no Docker socket.

## Recorded supplemental observations

The coding pass used Node 24.22.3, pnpm 10.33.4, PostgreSQL 13.23 on the existing
loopback sidecar, task-owned Redis 7.0.15 on 16380 and nginx 1.22.1. These PG13
results do not establish PG16 acceptance. Historical Users migrations ran before
the additive authorization migration through its separate migrator. The scoped
grant and reader-role verifier passed. Journeys schema preparation used Prisma
db push on an empty issue database and is not migration acceptance.

The actual Webpack production Users output started with a restricted profile role
and a distinct restricted authorization role. Private readiness, public discovery
and JWKS returned 200; SDK-style registration returned 201. Public exchange
returned 404 even with a supplied service credential. Private exchange without
credentials returned 403; authenticated private introspection returned 200 with
an inactive invalid token. A changed resource binding failed startup with exit 1.
No listener was created by that failed start. SIGTERM closed the enabled host
with exit 0.

After stopping Users and the proxy, the retained standalone wrapper bound the
same persisted issuer directly on loopback 14879. Discovery and authenticated
introspection returned 200; the replacement listener was closed. The wrapper was
then stopped before restoring Users and the allowlisted proxy. The private
operations CLI returned status through 4002 while configured discovery remained
on 14879. This is a host rollback observation, not full approval/content rollback.

The built MCP started through its existing environment-allowlisting shell route.
Readiness and resource metadata returned 200, advertising the public issuer.
Inspection of that owned process confirmed injected database and issuer-signing
environment names were absent. A retained synthetic registration in the old Auth
sentinel had the same row count and digest across the restoration. No existing
preview process or database was restarted, reset or used for these observations.

Fresh approval, two active connections, saved edits/history/management, the full
normal API/Admin launcher composition, controlled Media, live Firebase and image
startup were not executed in this pass. They remain in the PR's deferred feature
checklist. The observations above confer no end-to-end acceptance.
