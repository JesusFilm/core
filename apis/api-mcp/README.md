# Journeys MCP local runtime

See [operations and rollback](OPERATIONS.md) for durable cross-replica admission/effect controls, local fault checks, release declarations, cleanup ownership and deferred AWS qualification.

This workspace implements the portable runtime and granted journey reads, under [#10157](https://github.com/JesusFilm/core/issues/10157). `disabled` mode has an empty tool catalog. `granted-reads` mode registers `journeys_list`, `journey_read`, `journey_edit`, `journey_operation_get`, `journey_history`, `journey_undo` and `journey_redo`, using the separate issuer, restricted exchange, gateway and owning Journeys API. See [granted-read setup](GRANTED_READS.md) and [saved draft edits](SAVED_EDITS.md). The owning edit switch defaults off. Public URLs and guest access supply no authority. Source discovery, media acquisition and preview tools remain unavailable.

## Start locally

Use the repository's Node 24 and pnpm installation, from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm exec nx build api-mcp
export MCP_AUTH_MODE=disabled
export MCP_PUBLIC_URL=http://127.0.0.1:4010/mcp
pnpm exec nx start api-mcp
```

For source watch/restart during development, use `pnpm exec nx serve api-mcp`. No database, Firebase, Doppler, AWS identity, gateway secret or Hive publication is required. Neither build nor startup has a subgraph target.

In a second terminal:

```sh
curl --fail http://127.0.0.1:4010/health
curl --fail http://127.0.0.1:4010/ready
curl --fail http://127.0.0.1:4010/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-11-25' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"local-check","version":"1.0"}}}'
curl --fail http://127.0.0.1:4010/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-11-25' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

The last result contains `tools: []`. No MCP session ID is issued. Stop with Ctrl-C or SIGTERM. Missing/invalid required settings cause a nonzero exit with a redacted `startup_failed` event.

The SDK factory uses `legacy: 'stateless'` and `responseMode: 'json'`. Modern exchanges return JSON. The pinned SDK's legacy fallback returns a bounded SSE response; this is the SDK's built-in behavior, not a custom legacy adapter. It requires the Accept header above. The endpoint does not support subscriptions, optional resources/prompts, sampling, elicitation, tasks or streaming progress. GET/DELETE return 405 with `Allow: POST`; POST subscriptions are also denied through the SDK with a zero subscription limit. Modern listen returns a subscription-limit error; legacy listen is an unknown method. Modern requests carry the SDK's per-request envelope and MCP method/name headers. See `test/helpers.ts` for executable requests using the SDK's exported envelope constants.

SDK pins follow the [selected official release](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.4.0): server 2.4.0 and Node adapter 2.1.2. Each exchange creates a fresh server. No affinity, session store, grant cache or process-local execution authority is used.

## Configuration

All configuration is supplied at runtime. URL settings reject credentials, query strings and fragments. They require HTTPS except on exact loopback hostnames.

| Variable                      | Default / allowed value                       | Purpose                                                                                                     |
| ----------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MCP_AUTH_MODE`               | Required, `disabled` or `granted-reads`       | The latter requires the issuer, gateway and separate exchange credential.                                   |
| `MCP_PUBLIC_URL`              | Required, e.g. `http://127.0.0.1:4010/mcp`    | External origin and exact MCP path, including any ingress prefix. Cannot be `/`, `/health` or `/ready`.     |
| `MCP_HOST`                    | `127.0.0.1`                                   | Bind address. Supply `0.0.0.0` for a container.                                                             |
| `MCP_PORT`                    | `4010`, range 1–65535                         | Bind port, independent of external ingress port.                                                            |
| `MCP_ISSUER_URL`              | Required for granted reads                    | Separate issuer origin. Unused in disabled mode.                                                            |
| `MCP_GATEWAY_URL`             | Required for granted reads                    | Gateway origin. Granted reads use its closed `/mcp/reads` route.                                            |
| `MCP_EXCHANGE_CLIENT_SECRET`  | Required for granted reads, at least 32 bytes | Authenticates restricted exchange and output settlement. Distinct from introspection and owner credentials. |
| `MCP_ADMISSION_ENABLED`       | `true`, or `false`                            | Disabled admission returns 503 even if a proxy ignores readiness.                                           |
| `MCP_REQUEST_DEADLINE_MS`     | `20000`, maximum 20000                        | Bounds body receipt, protocol execution and buffered response.                                              |
| `MCP_DRAIN_DEADLINE_MS`       | `10000`, maximum 30000                        | Maximum transport drain before closing active connections.                                                  |
| `MCP_MAX_REQUEST_BYTES`       | `278528`, maximum 1048576                     | Trusted buffered request limit, including chunked bodies.                                                   |
| `MCP_MAX_RESPONSE_BYTES`      | `1048576`, maximum 4194304                    | Buffered response limit before any payload is released.                                                     |
| `MCP_MAX_CONCURRENT_REQUESTS` | `64`, maximum 256                             | Per-replica protocol admission bound. No entitlement/quota authority.                                       |

`GET /health` reports process liveness. `GET /ready` reports transport admission; `dataTools` identifies the configured mode. A stopped/draining admission gate makes readiness 503. Readiness does not assert authorization-service availability. Every data operation checks its required authorities and fails closed on an unavailable dependency; there is no cached allow.

The MCP route validates the actual Host header against the public hostname and permits a browser Origin only when it exactly equals the public origin. The ingress must preserve that Host; do not trust forwarded identity or forwarded-host headers. Health probes accept internal probe hostnames and return no private data.

Logs contain fixed event names, HTTP status and duration only. They omit headers, URLs, bodies, tool arguments/results and raw errors. The SDK emits a constant warning about JSON response mode. There is no audit store in this slice. The later operational owner must configure the agreed 90-day log retention; this runtime does not claim to implement durable audit cleanup.

## Authoring flags

Issue #10752 moves MCP authoring targeting into this service. API Journeys retains
ACLs, revisions, planning, atomic saves and history. Its MCP handlers have no
LaunchDarkly import or SDK-key requirement. Admin/GraphQL, public chat, template
tracking and API Media's independent provider are unchanged.

Supply the following in the MCP process, in addition to the granted-read settings.
Use the existing environment's secret manager; never copy a production key into
local tests. The internal secret is the same transport key already provisioned as
`JOURNEYS_MCP_INTERNAL_SECRET` and `GATEWAY_MCP_INTERNAL_SECRET`. The issuer
public JWK is verification material only.

```sh
export MCP_AUTHORING_ENABLED=true
export MCP_AUTHORING_INTERNAL_URL=http://127.0.0.1:4010/internal/authoring/decision
export MCP_READ_ISSUER=http://127.0.0.1:4011
export MCP_READ_GATEWAY_AUDIENCE=http://127.0.0.1:4000/mcp/reads
export MCP_READ_ENVIRONMENT=local
export MCP_READ_PUBLIC_KEY="$ISSUER_PUBLIC_JWK"
export MCP_AUTHORING_INTERNAL_SECRET="$JOURNEYS_GATEWAY_TRANSPORT_SECRET"
export MCP_LAUNCH_DARKLY_SDK_KEY="$LOCAL_ENVIRONMENT_LAUNCH_DARKLY_KEY"
export GOOGLE_APPLICATION_JSON="$LOCAL_FIREBASE_SERVICE_ACCOUNT_JSON"
```

Configure `MCP_AUTHORING_AUTHORITY_URL` in Journeys to the exact private decision
URL. It comes from deployment configuration, never a tool argument or callback
supplied by the caller. The callback requires the issuer-signed request credential
and the existing internal HMAC body signature. There is no public flag query tool.

The SDK starts lazily on the first configured evaluation and has a three-second
initialization budget. Each MCP runtime owns and closes its own SDK client after
transport drain. SDK state is separate from the shared web singleton and from
other runtime/environment instances. Every evaluation resolves the verified
subject's current Firebase UID, display name and email and uses the same Admin
targeting fields. No per-actor allow or identity result is cached across calls,
chats, grants or reconnects. Missing keys, identity failure, invalid/uninitialized
flag state, SDK errors and shutdown return no available features. SDK warnings,
including retryable stream failures, also invalidate the current client even if
its cached flag state still reports valid. An evaluation in progress cannot
release an allow result from that client after the failure is observed. The next
evaluation replaces it and requires a fresh initial flag snapshot within the
three-second initialization budget. Initialization failure permits another
attempt; raw SDK diagnostics are suppressed. This detects failures reported by
the SDK, not silent network loss before the SDK's stream timeout detects it.

`tools/list` authenticates with a request-bound exchange and refreshes the schema
for the current actor. Refreshing discovery or `journey_read` picks up flag changes
without OAuth reauthorization. Unrestricted alternatives remain in `journey_edit`.
Read capabilities intersect owner commands; history requirements come from owner
restoration planning. Submitted commands still require a fresh decision for the
actual write, independently of the advertised schema.

Optional read and discovery capabilities have a 250 ms evaluation budget. MCP
skips evaluation when the remaining request time is reserved for final output
authorization, up to its 15-second transport budget. Requests configured below
20 seconds reserve three quarters of their total time for output authorization.
Timeouts and evaluator failures remove gated capabilities while preserving the
owner content, fingerprint and final permission check. Late evaluation results
cannot change that response or authorize a write. The SDK may finish initializing
in the background; refreshed discovery evaluates the actor again.

Journeys classifies requirements from concrete write plans, including copied
descendants. It requests a planning decision before coordinator acceptance and a
new decision for the final plan under owning locks, before effects. The decision
binds the complete signed credential and environment, journey, expected revision,
plan/history fingerprint and phase. The credential binds actor, client,
connection/grant, request/executor and exact payload. Version, signature, binding
and expiry are checked locally. The final decision lasts at most two seconds and
is checked again as the transaction's last application check before commit.
Database commit follows that check; this is a bounded application interval, not
atomic synchronization with a LaunchDarkly change. An expired decision rolls back
the transaction. Current ACL/grant fences, lifecycle, output release and exact
replay remain authoritative. Retained receipts do not need a new flag approval.

Run the compatible HTTP route with synthetic local state and controlled identity,
catalog and LaunchDarkly adapters:

```sh
MCP_STRUCTURE_TEST_ISSUE=10752 MCP_STRUCTURE_TEST_SUITE=appearance \
  node tools/scripts/test-mcp-structure.mjs
MCP_EDITS_TEST_ISSUE=10752 node tools/scripts/test-mcp-edits.mjs
```

Both commands create only issue-specific local databases. These results do not
qualify live Firebase, LaunchDarkly, AWS, browsers, Claude or ChatGPT. Record those
checks in the [release checklist](ACCEPTANCE.md#deferred-feature-checks).

## Verify

```sh
pnpm exec nx lint api-mcp
pnpm exec nx type-check api-mcp
pnpm exec vitest run --config apis/api-mcp/vitest.config.mts
```

Tests invoke real listening HTTP endpoints. `test/replicas.spec.ts` starts two separate processes behind a round-robin test proxy, sends both supported protocol profiles across them, abruptly replaces one and checks the survivor. It also checks graceful settlement and bounded forced transport shutdown. `test/fixture.ts` registers synthetic echo/delay/size tools through a test factory; the release entrypoint never imports it. There is no environment switch that enables fixtures. Fixed synthetic data is protocol evidence only, not authentication, current-rights, grant, database-participant or real-client evidence.

Tests cover missing/invalid configuration, empty release tools, unsupported POST capabilities, Host/Origin rejection, unavailable admission, request isolation, input/output bounds, deadlines, health/readiness, redacted logs and replacement. SIGTERM and SIGINT share one shutdown handler. After transport cleanup and log flushing, the process exits even if outstanding work ignores cancellation. A transport timeout or terminated replica proves nothing about an owning backend executor. The implemented Typography participant uses durable permits, current generations, transactional receipts, expiry checks after locks and positive executor fencing. It also protects failed results at final output. Later data capabilities must supply their own real participants before enablement. See [saved edits](SAVED_EDITS.md) for accepted-write draining and retention. No media assets are removed. A1/A9/A17/A19 remain broader release cases; this ticket supplies only their runtime prerequisite evidence.

## Local evidence, 13 November 2026

Workspace build, lint and TypeScript 7 checks passed. The Vitest suite passed 37 tests through real HTTP listeners, including both profiles across two processes and replacement. A separate smoke run used `pnpm exec nx start api-mcp` with `MCP_PUBLIC_URL=http://127.0.0.1:14010/agents/mcp` and verified readiness, legacy initialization, an empty release catalog and fixture denial. The built bundle exited 1 for an unsupported auth mode with only a redacted startup event. Container build/run and image identity evidence remain unexecuted for the runner reason below.

## Portable image and AWS handoff

Build the same release bundle first, then build and run the image from the repository root:

```sh
pnpm exec nx build api-mcp
docker build --platform linux/amd64 -f apis/api-mcp/Dockerfile -t journeys-mcp:10572 .
docker image inspect journeys-mcp:10572 --format '{{.Id}} {{.Os}}/{{.Architecture}}'
docker run --rm --name journeys-mcp-10572 -p 4010:4010 \
  -e MCP_HOST=0.0.0.0 -e MCP_AUTH_MODE=disabled \
  -e MCP_PUBLIC_URL=http://127.0.0.1:4010/mcp journeys-mcp:10572
```

The `MCP portable runtime` PR workflow uses the existing Core CI runner to build and load this image without credentials or publication. It runs both protocol profiles against the actual container, verifies empty release tools and fixture denial, and uploads `mcp-image-qualification` with the build manifest digest, image ID, OS/architecture and HTTP observations. This is local container evidence on CI, not an AWS deployment. The image is not qualified until that job passes.

Repeat the curl checks against the container. Record the image ID and architecture from inspect; when publishing later, also record the registry manifest digest and deploy by that digest. No registry publication is required for local qualification. `Dockerfile.dockerignore` restricts the build context to the bundled release file, excluding `.env`, databases, source fixtures and local data. The image runs as the Node user with no installation or network fetch at startup. Configuration and endpoints remain outside it. For ARM, build and qualify `linux/arm64` separately rather than treating an amd64 run as ARM evidence.

[#10583](https://github.com/JesusFilm/core/issues/10583) owns registry publication, AWS task permissions, secrets, DNS/TLS/ingress, two deployed replicas, replacement and deployed digest evidence. Set the ingress/task stop timeout above the configured drain bound, preserve external Host/path and route liveness/readiness probes. Package and deploy this service independently of GraphQL/Hive publication. It needs no direct database, issuer signing key, Firebase admin, gateway HMAC, unrestricted interop token or provider credential. Do not add these to its image or task role. Later scoped identity/gateway trust must arrive through their owning slices.

The portable image has not yet been built or run in this runner: it has neither Docker/Podman nor a daemon socket, and `unshare -Ur true` is denied. No image digest or architecture qualification is claimed until that check runs on a container-capable local runner or the Core CI qualification job passes. Local process replacement does not qualify ECS tasks, ingress or AWS availability. No AWS deployment, production deployment, Claude or ChatGPT product test is claimed.
