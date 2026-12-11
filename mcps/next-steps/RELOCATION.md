# Next Steps MCP workspace and deployment handoff

Issue #10783, under #10153, moves the portable service to this workspace.
The implementation predecessor is `fac66fa436951aaa32de7f6d5af6230db1744c52`
on `feature/11-12-SC-journeys-mcp`. It includes the merged API Users host,
local cutover, standalone retirement and unit-only prerequisites. The move
does not require a database migration or new consent.

## Build and selection contract for #10583

[deployment.json](deployment.json) records the explicit build mapping:

| Setting             | Value                                             |
| ------------------- | ------------------------------------------------- |
| Nx and pnpm project | `mcp-next-steps`                                  |
| Workspace           | `mcps/next-steps`                                 |
| Build target        | `mcp-next-steps:build`                            |
| Bundle              | `dist/mcps/next-steps/main.cjs`                   |
| Dockerfile          | `mcps/next-steps/Dockerfile`                      |
| Build context       | Repository root, `.`                              |
| Local image family  | `journeys-mcp`                                    |
| Runtime             | Node 24, non-root `node`, port 4010, SIGTERM      |
| Unit results        | `coverage/unit-results/mcp-next-steps/tests.json` |
| Unit coverage       | `coverage/mcps/next-steps/cobertura-coverage.xml` |

The AWS owner must choose and configure cloud resource names explicitly.
Do not derive an ECR repository, ECS service, issuer or public URL from this
folder. The API deployment worker assumes `apis/<name>/Dockerfile` and publishes
a Hive subgraph. It cannot deploy this service. MCP has no `deploy`,
`generate-graphql` or `subgraph-check` target and stays outside the existing
GraphQL deployment matrix until #10583 supplies its independent deployment path.
This ticket adds no deployment target, image push or cloud configuration.

Use Nx dependency selection for build candidates, including shared contracts:

```sh
pnpm exec nx show projects --affected --base=<predecessor> --head=<candidate> --withTarget=build
pnpm exec nx show projects --affected --files=mcps/next-steps/src/config.ts --withTarget=test-unit
pnpm exec nx show projects --affected --files=libs/yoga/src/mcp/readContract.ts --withTarget=build
```

The MCP unit workflow selects the new directory, shared libraries, participating
owners, local launcher, inventory and toolchain changes. The portable runtime
workflow selects the new directory, shared libraries and toolchain changes, then
builds this bundle and `journeys-mcp:build-<commit>` from the repository root.
Neither workflow starts application containers for unit verification.

## Connected Agents ingress addition for #10583

Issue #10972 adds the exact public issuer route
`/connections/[A-Za-z0-9-]{1,128}/delete`. Route only POST and OPTIONS to the
existing API Users authorization backend. Reject GET, DELETE and other methods,
extra suffixes and encoded path variants. Keep the existing exact Admin Origin
check, management cookie/CSRF, owner identity and environment restrictions.
The server route allowlist and
[`authorization.nginx.conf.template`](../../apis/api-users/authorization.nginx.conf.template)
include this entry for the normal isolated preview. Match it in staging ingress
under #10583 before qualifying the Admin Delete action.

Apply the additive Users `hide_disconnected_connections` migration before starting
the updated Users binary. It adds nullable `UserAIAgent.deletedAt`; no rows or
revocation/history state are removed. Repeat the Users runtime-grant verification
from [the storage provisioning guide](../../libs/prisma/users/AUTHORIZATION.md).
A rollback to an older binary retains the column and data but displays hidden rows
again because that binary lacks the list filter. Keep this limitation in the
release record. Staging routing, migration and browser observations remain pending
until the deployment owner records them.

## Local configuration and compatibility

`pnpm dev:api` continues to own Users and Media. `pnpm dev:mcp` adds only
`mcp-next-steps`. For the isolated profile launcher, rename only `api-mcp.env`
to `mcp-next-steps.env`; preserve its values and the other participant profiles.
Use [LOCAL_AUTHORIZATION.md](LOCAL_AUTHORIZATION.md) for the existing explicit
API Users authorization and private/public endpoint configuration.

The shell launcher still admits only `PATH`, `HOME`, `PNPM_HOME`,
`GOOGLE_APPLICATION_JSON` and `MCP_*`. The configured bind address defaults
to loopback; containers must explicitly set `MCP_HOST=0.0.0.0`.
Public tool names, server identity, log identity, resource and issuer URLs,
environment keys and private routes retain their existing contracts. In
particular, the sample `api-mcp.service.internal` address is a configured private
hostname, independent of the Nx project name.

Historical inventories in [TESTING.md](TESTING.md), dated evidence and pinned
GitHub source links retain former names. They are not executable paths. Active
unit inventories, imports, startup commands and coverage use the new workspace.
No removed process, browser, database or image-endpoint suite is relocated.

## Rollback and pending observations

Before qualifying a new image, retain the previous image digest, its exact source
revision and matching configuration. To roll back this relocation locally, stop
the owned candidate within its configured drain bound, use a separate checkout
of `fac66fa436951aaa32de7f6d5af6230db1744c52` and its pinned pnpm lockfile,
restore the profile filename to `api-mcp.env`, and use `nx build api-mcp`,
`nx start api-mcp` or the previously qualified `journeys-mcp` image digest.
At that revision the Dockerfile is `apis/api-mcp/Dockerfile` and its bundle is
`dist/apis/api-mcp/main.cjs`. Keep the same resource/issuer URLs, credentials,
Users authority, storage and connection identities. Do not restore standalone
Auth or reset any database. Existing release compatibility declarations and
settlement requirements still apply; see [OPERATIONS.md](OPERATIONS.md).

Unit success does not prove the following observations. Record each against the
candidate image and matching configuration before final acceptance:

- Clean-checkout install/discovery/build, normal serve/start composition and
  startup environment isolation.
- Host Docker build, image ID/architecture/digest, non-root identity, readiness
  and bounded shutdown in both disabled and intended enabled configuration.
- Actual resource discovery, API Users authorization and consent, one permitted
  operation, View-only/unauthorized denial and unavailable-dependency behavior.
- Stop and restore the predecessor image/configuration, retaining the same
  connection and data without a fresh consent caused by this source move.

Use isolated synthetic state and approved existing services. A human performs
browser sign-in/consent. The initial feature-buildout policy allows publishing
the code with these observations explicitly pending. AWS, provider and real
Claude/ChatGPT qualification remain with #10583/#10565. No deployment or live
journey mutation is authorized here.
