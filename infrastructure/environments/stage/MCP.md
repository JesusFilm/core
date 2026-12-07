# NextSteps MCP stage infrastructure review

Issue #10866 supplies code for infrastructure review under #10153. The operator
owns apply and deployment under #10583. Leave this PR and branch open at Approved.
Do not merge, enable auto-merge or run `atlantis apply`. Atlantis has automerge
enabled after apply; its existing policy is unchanged.

## Default and bootstrap order

`mcp_stage = {}` prepares only `jfp-mcp-next-steps-stage`, an immutable-tag ECR
repository with scan-on-push. It does not read the new Doppler token, populate MCP
SSM parameters, create tasks, publish DNS or add ingress. Existing participants
receive no additional environment names or proxy when the gate is off. Production
does not consume the gate. The shared ECS module's new inputs default to their
previous behavior.

The unused MCP Doppler provider receives the non-secret `mcp-stage-disabled`
sentinel while the gate is off, because the locked provider requires a non-null
token even with zero selected data sources. This does not authenticate or read
Doppler. Enabling the gate replaces it with the declared SSM token.

The operator must approve these names and the sequence before executing it:

1. Review a redacted plan against the existing root state. Isolate the ECR
   bootstrap from runtime activation. The repository address is
   `module.stage.module.mcp_next_steps.aws_ecr_repository.mcp`; a narrowly scoped
   bootstrap plan can prepare it before any image exists. Targeted planning is
   incomplete evidence and does not replace review of the full root plan.
2. Read `tofu -chdir=infrastructure output -json mcp_stage_repository` after the
   separately authorized preparation. It identifies the repository name and URL,
   without embedding an AWS account ID in source. Keep the repository and previous
   image digests for rollback. There is no automatic image-expiration policy.
3. Build and qualify the image using `mcps/next-steps/deployment.json`: Nx project
   `mcp-next-steps`, target `mcp-next-steps:build`, bundle
   `dist/mcps/next-steps/main.cjs`, Dockerfile `mcps/next-steps/Dockerfile`, context
   repository root. Publish using the authorized #10583 workflow. This PR adds no
   image publishing or deployment workflow.
4. Record the exact pushed digest, source revision and linux/amd64 qualification.
   The operator can obtain the digest from ECR with
   `aws ecr describe-images --region us-east-2 --repository-name jfp-mcp-next-steps-stage --image-ids imageTag=APPROVED_TAG --query 'imageDetails[0].imageDigest' --output text`.
   Task definitions use `repository_url@sha256:...`, never `latest` or an image tag.
   Also qualify and record a digest-pinned official nginx image with `/bin/sh`,
   `base64` and `nginx`; supply it as `users_proxy_image`. No proxy image is chosen
   or published by this review.
5. Provision the restricted Users authority role and migrations using
   [Users' provisioning contract](../../../libs/prisma/users/AUTHORIZATION.md).
   Populate the stage-only configuration below, check exact bindings and distinct
   participant credentials, and qualify compatible Users, Gateway, Journeys and
   Media images. Runtime tasks must not receive migration credentials.
6. Under #10583 authorization, keep the default admission enabled for the ALB
   readiness check and supply
   `mcp_stage.enabled = true`, `image_digest`
   and `users_proxy_image`. Missing or malformed digests fail validation. Approve
   a fresh redacted plan, including the Users task definition change, its proxy,
   2 GiB task budget and additional target group. Stage tasks and ALB routes are
   configured together; ECS waits for target group listener associations.
7. The operator deploys the qualified participants after their prerequisites pass.
   Use the live API Users controls and ingress to control test admission.
   Execute smoke, two-replica replacement, drain,
   denial and rollback qualification. Retain evidence under #10583/#10565.

If the release includes the live editor update feature (#10901), apply its
Journeys database migration and deploy the matching Journeys and Gateway schema
before updating Admin. Verify the existing GraphQL SSE route through staging
ingress and check reconnect across replicas.

## DNS, TLS and routing proposal

Every proposed hostname uses the existing stage zone and validated
`*.stage.central.jesusfilm.org` ACM certificate. Confirm DNS availability, internal
443 listener availability and public rule priorities 200, 201, 210 through 217 and 229.
These are proposals pending operator approval, not a claim of provisioned names.

| Hostname in `stage.central.jesusfilm.org` | Destination                                                                                 | Allowed routes                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `mcp-nextsteps`                           | Existing public ALB HTTPS listener, MCP port 4010                                           | POST `/mcp`, GET `/.well-known/oauth-protected-resource/mcp`                                            |
| `auth-nextsteps`                          | Existing public ALB HTTPS listener, Users proxy port 8080, Users port 4002                  | Exact public issuer paths and methods from [AUTHORIZATION.md](../../../apis/api-users/AUTHORIZATION.md) |
| `users-mcp-private`                       | Existing internal ALB, new HTTPS 443 listener, existing Users target group, proxy port 8081 | GraphQL, private probes, introspection and internal authority routes                                    |
| `mcp-private`                             | Internal HTTPS listener, MCP port 4010                                                      | `/internal/authoring/decision`, `/health`, `/ready`                                                     |
| `journeys-mcp-private`                    | Internal HTTPS listener, existing Journeys target group port 4004                           | `/mcp/*` and private probes                                                                             |
| `media-mcp-private`                       | Internal HTTPS listener, existing Media target group port 4005                              | `/mcp/*` and private probes                                                                             |

The private CNAMEs are in public DNS but resolve to the internal ALB's private
addresses. Network isolation comes from the internal ALB and security groups.
Public DNS resolution does not grant network access. No new public owning-API
endpoint is introduced. Gateway retains its existing public hostname and rules,
including its authenticated `/mcp/reads` relay. Existing private API listeners and
federation URLs remain in place.

Issuer rules admit only discovery, JWKS, `/auth` with an optional bounded ID,
`/reg`, `/token`, the named interaction endpoints and the named connection
management endpoints. Regex paths prevent a wildcard from exposing nested
internal routes. Each rule also checks the exact host and allowed methods. A 404
fallback covers both public hosts; the internal HTTPS listener also defaults to 404. Backend authorization remains required.

The Users proxy adapts the existing local ingress fixture. It rewrites public and
private Host headers to their configured identities and removes `Forwarded` and
`X-Forwarded-Host`. It sets the forwarded scheme to HTTPS, bounds public bodies to
16 KiB and private bodies to 2 MiB, and uses 10-second body/send/read timeouts.
It supplies the private Host for ALB readiness probes, which otherwise carry a
target IP and fail Users' host validation. Its public readiness location is
reachable by the ALB, but has no public listener rule. The existing Gateway's
private Users requests pass through port 8081, which supplies the same private
Host. Access logs are disabled to avoid recording OAuth query data. Application
events and critical proxy errors use the existing log path.

## Configuration and secret references

The dedicated Doppler config is exactly `mcp-nextsteps/stg`. The proposed,
unprovisioned token reference is
`/terraform/prd/DOPPLER_MCP_NEXTSTEPS_STAGE_TOKEN`, a SecureString following the
repository's existing token naming convention. The `prd` path segment is the
central infrastructure namespace, not permission to use production credentials.
The token must be scoped to this stage config. OpenTofu reads it; ECS does not.

Terraform supplies the known endpoints, audiences, environments and flags as
plain ECS environment values. They are derived in [`mcp.tf`](mcp.tf), with the
proposed hostnames defined once in `local.mcp_hosts`. Gateway keeps its existing
public origin. Do not provision those values as new Doppler/SSM entries.

The explicit credential allowlist in
[`mcps/next-steps/infrastructure/main.tf`](../../../mcps/next-steps/infrastructure/main.tf)
publishes credentials to `/ecs/mcp-nextsteps/stage/NAME` as SecureStrings. ECS
injects references, not literal secrets. Counterpart names in
[`mcp.tf`](mcp.tf) extend the existing `api-users`, `api-gateway`, `api-journeys`
and `api-media` stage service allowlists and SSM paths. Use their existing stage
Doppler configs and existing SSM token references; do not introduce replacement
service configs. Check the live stage config selected by each existing token.
Every required key must exist and be nonempty before enabling the gate. Missing
or blank required values, including `PG_DATABASE_URL_USERS_AUTH`, fail a plan
precondition naming the setting before SSM publication. Provision the restricted
Users role and populate that URL first; an empty placeholder cannot enable Users.
Optional
`AUTH_CIMD_ORIGINS` in API Users and `MCP_MEDIA_INGRESS_URL` in API Media are
published to SSM and injected only when configured. Dynamic client registration
can use an empty origins list.

| Setting                                                                                                                          | Proposed value or binding                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| MCP `MCP_HOST`, `MCP_PORT`                                                                                                       | `0.0.0.0`, `4010`                                                                                                                |
| `MCP_PUBLIC_URL`, Users `AUTH_AUDIENCE`                                                                                          | `https://mcp-nextsteps.stage.central.jesusfilm.org/mcp`                                                                          |
| `MCP_ISSUER_URL`, all `MCP_READ_ISSUER`, Users `AUTH_ISSUER`                                                                     | `https://auth-nextsteps.stage.central.jesusfilm.org`                                                                             |
| `MCP_AUTHORITY_URL`, owning APIs' `MCP_READ_AUTHORITY_URL`, Users `USERS_AUTHORIZATION_PRIVATE_ORIGIN`                           | `https://users-mcp-private.stage.central.jesusfilm.org`                                                                          |
| `MCP_GATEWAY_URL`                                                                                                                | `https://api-gateway.stage.central.jesusfilm.org`                                                                                |
| All `MCP_READ_GATEWAY_AUDIENCE`, Users `AUTH_READ_GATEWAY_AUDIENCE`                                                              | `https://api-gateway.stage.central.jesusfilm.org/mcp/reads`                                                                      |
| Users `AUTH_GATEWAY_URL`                                                                                                         | `https://api-gateway.stage.central.jesusfilm.org/graphql`                                                                        |
| Gateway `MCP_READ_OWNER_URL`                                                                                                     | `https://journeys-mcp-private.stage.central.jesusfilm.org/mcp/reads`                                                             |
| Journeys `MCP_MEDIA_OWNER_URL`                                                                                                   | `https://media-mcp-private.stage.central.jesusfilm.org/mcp/media-sources`                                                        |
| MCP `MCP_AUTHORING_INTERNAL_URL`, Journeys `MCP_AUTHORING_AUTHORITY_URL`                                                         | `https://mcp-private.stage.central.jesusfilm.org/internal/authoring/decision`                                                    |
| All `MCP_READ_ENVIRONMENT`, Users `AUTH_ENVIRONMENT`                                                                             | `stage`                                                                                                                          |
| `MCP_AUTH_MODE`                                                                                                                  | `granted-reads` for qualification; never use disabled auth as an enabled rollout shortcut                                        |
| `MCP_ADMISSION_ENABLED`                                                                                                          | `true` for an enabled ECS task. The ALB expects 200 from `/ready`, which returns 503 while false.                                |
| `MCP_AUTHORING_ENABLED`, Users `USERS_AUTHORIZATION_ENABLED`, Gateway/Journeys `MCP_READS_ENABLED`, Journeys `MCP_EDITS_ENABLED` | `mcp_stage.features` controls authoring and edits; Users authorization and reads are on when the runtime gate is enabled         |
| `MCP_REQUEST_DEADLINE_MS`, `MCP_DRAIN_DEADLINE_MS`                                                                               | `20000`, `10000`                                                                                                                 |
| `MCP_MAX_REQUEST_BYTES`, `MCP_MAX_RESPONSE_BYTES`, `MCP_MAX_CONCURRENT_REQUESTS`                                                 | `278528`, `1048576`, `64` per replica                                                                                            |
| All `MCP_READ_PUBLIC_KEY`                                                                                                        | Only the public verification JWK from Users' signing key set                                                                     |
| Users `AUTH_ADMIN_ORIGIN`, existing `JOURNEYS_ADMIN_URL`, `AUTH_FIREBASE_PROJECT_ID`, `GOOGLE_APPLICATION_JSON`                  | Exact approved stage Admin origin and matching stage Firebase project                                                            |
| Users `AUTH_CLIENTS`, `AUTH_CIMD_ORIGINS`                                                                                        | `AUTH_CLIENTS` comes from `mcp_stage.auth_clients`; `AUTH_CIMD_ORIGINS` stays an optional Doppler allowlist. No wildcard origins |

Provision independent random participant credentials of at least 32 bytes. Preserve
these counterpart bindings, and keep the separate groups distinct:

| Users or owner setting                  | Counterpart                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `AUTH_EXCHANGE_CLIENT_SECRET`           | MCP `MCP_EXCHANGE_CLIENT_SECRET`                                              |
| `AUTH_READ_OWNER_SECRET`                | Journeys `JOURNEYS_MCP_AUTHORITY_SECRET`                                      |
| `AUTH_READ_MEDIA_SECRET`                | Media `MEDIA_MCP_AUTHORITY_SECRET`                                            |
| `AUTH_PERMISSION_JOURNEYS_SECRET`       | Journeys `MCP_PERMISSION_AUTHORITY_SECRET`                                    |
| `AUTH_PERMISSION_MEDIA_SECRET`          | Media `MCP_PERMISSION_MEDIA_SECRET`                                           |
| Journeys `JOURNEYS_MCP_INTERNAL_SECRET` | Gateway `GATEWAY_MCP_INTERNAL_SECRET` and MCP `MCP_AUTHORING_INTERNAL_SECRET` |
| Media `MEDIA_MCP_INTERNAL_SECRET`       | Journeys `MEDIA_MCP_INTERNAL_SECRET`                                          |

Users alone retains `AUTH_JWKS`, `AUTH_COOKIE_KEYS`,
`AUTH_INTROSPECTION_CLIENT_SECRET`, `AUTH_OPERATIONS_SECRET` and
`PG_DATABASE_URL_USERS_AUTH`. `AUTH_INTROSPECTION_CLIENT_ID` is plain environment
from `mcp_stage.introspection_client_id`, default `mcp-nextsteps-stage`. Embedded
Users retires accounts in-process, so it does not select or require
`AUTH_PERMISSION_USERS_SECRET`. Non-embedded authorization still requires that
credential, and any supplied credentials must remain distinct. Follow its
same-database, different-role and
`sslmode=verify-full` requirements. Operations credentials stay with the operator
and Users. No authority private key, database URL, media credential or AWS access
key is selected for the MCP task. Its LaunchDarkly key is
`MCP_LAUNCH_DARKLY_SDK_KEY`. When `MCP_AUTHORING_ENABLED=true`, provision
the String `GOOGLE_APPLICATION_JSON` in `mcp-nextsteps/stg` as the Doppler
cross-project reference `${api-users.stg.GOOGLE_APPLICATION_JSON}`. Reuse the
existing API Users Firebase identity rather than copying its JSON. The MCP task
receives it via a
SecureString reference only in authoring mode. Use the same Firebase project
as API Users.

Media retains all existing Cloudflare, Mux, Unsplash and Firebase credentials.
Its `JOURNEYS_ADMIN_URL` is explicitly selected for the upload-origin check.
For #10926 staging generation, retain the existing Editor generator settings
`CLOUDFLARE_IMAGES_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_IMAGE_ACCOUNT`.
`MCP_IMAGE_GENERATION_ENABLED` is supplied to both Media and Journeys from the
same feature input. Leave `CLOUDFLARE_WORKERS_AI_TOKEN` unselected for this rollout.
Keep the media/upload/video/generation booleans false until their provider and
ingress qualification is complete. Optional unprovisioned Media references are
`CLOUDFLARE_WORKERS_AI_TOKEN`, `YOUTUBE_CAPTIONS_CLIENT_ID`,
`YOUTUBE_CAPTIONS_CLIENT_SECRET`, and `YOUTUBE_CAPTIONS_REFRESH_TOKEN`. Select only
approved populated names with `mcp_stage.media_provider_variables`; this input
rejects other names, with validation owned only by the stage module. Do not add
them to MCP. Media uses its code defaults for `MCP_MEDIA_UPLOAD_LIMIT`,
`MCP_GENERATION_POLL_INTERVAL_MS` and `MCP_GENERATION_OBSERVATION_MS`, respectively
`2`, `10000` and `900000`; these no longer require Doppler/SSM entries.

All optional capabilities default off in the single `mcp_stage.features` object:
`authoring`, `edits`, `media`, `image_uploads`, `video_uploads` and
`image_generation`. Terraform fans the media flags out to Journeys and Media.
Authoring also selects MCP's Firebase identity and authority credentials.
Changing a feature requires a qualified participant image and the corresponding
manual checks before the operator enables it. The runtime gate remains off by
default. For example, the reviewed generation mapping for #10583 is
`features.image_generation` to `MCP_IMAGE_GENERATION_ENABLED` in both owners,
using their existing credentials and no dedicated Workers AI token.

MCP uses code defaults for port 4010, admission enabled, request deadline 20000 ms,
drain 10000 ms, request limit 278528 bytes, response limit 1048576 bytes and
concurrency 64. No matching Doppler/SSM keys are needed. A non-default module port
is injected as plain environment to keep its listener and target group aligned.
The host remains explicitly `0.0.0.0` because the code default is loopback.

Real-client registrations are operator data in `mcp_stage.auth_clients`, a list
of `client_id`, `client_name` and `redirect_uris`, default empty. Populate exact
approved client redirects rather than deriving them from the infrastructure
hostnames. Stage identity values `AUTH_ADMIN_ORIGIN`, `AUTH_FIREBASE_PROJECT_ID`
and `JOURNEYS_ADMIN_URL` retain their existing Doppler ownership; they are not
inferred from an MCP hostname. Keep the Firebase project matched to the referenced
API Users identity. Other derived endpoints and flags need no Doppler copy.

For Admin consent, sync `MCP_ISSUER_URL` from `journeys-admin/stg` to the existing
staging Vercel deployment. Once approved, set
the same browser-reachable HTTPS `MCP_MEDIA_INGRESS_URL` in `api-media/stg`
and `journeys-admin/stg`, and sync it to the Admin deployment. The current browser
fallback needs the authenticated `/mcp/uploads/{jobId}` metadata route and
provider callbacks still need operator qualification. The stage routing above
keeps the existing internal Media listener private. File bytes go directly
to Cloudflare Images or Mux.

A GraphQL upload-job migration through Gateway would remove the browser-facing
Media metadata origin, its CORS policy and `MCP_MEDIA_INGRESS_URL`. This PR keeps
that optional setting for the current REST contract and does not open new public
Media ingress. Migrating the four operations also requires Media schema,
Gateway composition, Admin Apollo/JWT calls and job-output cleanup verification.
Complete that application change before removing the compatibility setting.

Replacing the Users proxy with a separate public OAuth listener is also an
application change. The current Users host has a single listener on 4002, rejects
unknown Host headers and handles readiness after that check. A second port alone
would leave target-IP health probes and existing Gateway requests failing. An
owning-runtime change must implement and unit-test listener isolation, forwarded
headers, issuer URL construction, private readiness and Gateway compatibility,
then qualify the matching image and security-group/target-group changes before
dropping the proxy. Keep the existing proxy and its qualification requirements
until that contract is available.

The reviewer confirmed operator ownership of the restricted Users database role
and SSM Doppler token. This records ownership only; verify their provisioning
under #10583 without copying Slack credentials into this repository.

SecureString values and Doppler data still enter sensitive OpenTofu state. The
existing encrypted, locked remote backend and access controls remain required.
Do not commit populated tfvars, state, binary plans or secret-bearing output.

## Runtime and IAM

MCP uses the existing stage cluster and private subnets, on standard Fargate
linux/amd64. Its fixed replica count defaults to two and permits two through four.
Each task has 0.5 vCPU and 1 GiB. There is no autoscaler that can silently defeat
the disabled gate. Rolling replacement uses 100% minimum healthy and 200% maximum,
with ECS deployment failure rollback. ALB readiness is `/ready`, liveness is
`/health`, grace is 60 seconds, deregistration is 30 seconds and the container
stop timeout is 60 seconds. The application transport drain is 10 seconds.

Only the public and internal ALB security groups can reach MCP port 4010. Tasks
have no public IP. Existing private-subnet NAT provides outbound HTTPS for the
approved services and LaunchDarkly. The Users extra security group permits only
the public ALB to proxy port 8080; its private side keeps the existing internal
security group. Both processes share the task network, but the application port
4002 is not directly exposed through the new public target group.

MCP's application task role has no attached policies. Its execution role can pull
only this ECR repository, read only its declared SSM parameter ARNs and write only
its CloudWatch log group. ECR authorization requires the standard wildcard token
permission. Default SSM encryption uses the AWS-managed key; a future customer key
requires a separately reviewed scoped decrypt grant. The service token is never
injected. ECS Exec is disabled. MCP writes JSON stdout to CloudWatch with 14-day
retention, without introducing Datadog/AWS credentials into its task. Existing
participant roles and logging remain under their current service contracts.

## Review verification and later operator evidence

Use [OpenTofu 1.11.8](https://github.com/opentofu/opentofu/releases/tag/v1.11.8).
The worker used the official `tofu_1.11.8_linux_amd64.zip` and checked it against
the published SHA256SUMS before extraction. SHA256:
`797af5739a1b944dd59190d618df8f969d539477e9b88fb561eecd7fa4b76b7c`.

Run from the repository root:

```sh
tofu -chdir=infrastructure fmt -check -recursive
tofu -chdir=infrastructure init -backend=false
tofu -chdir=infrastructure validate
tofu -chdir=infrastructure test \
  -filter=tests/mcp.tftest.hcl \
  -filter=tests/ecs-optional-doppler.tftest.hcl
```

Also format the scoped MCP/API module folders. The thirteen mocked, plan-only checks
cover bootstrap isolation, enabled ingress and replicas, public route allowlists,
Firebase-backed authoring, optional Doppler settings, missing images, production
rejection, replica limits, required-secret rejection and plain-environment/secret
separation. Stage service qualification requires separate operator evidence. MCP automated verification remains unit-only under #10799 and
[the testing contract](../../../mcps/next-steps/TESTING.md). The mocked plans
check configuration without listeners or service processes.

### Manual Users ingress qualification

Under #10583, the operator must qualify the selected digest-pinned nginx image
with the compatible Users image and rendered proxy configuration. Use the
[Users public route/method contract](../../../apis/api-users/AUTHORIZATION.md)
and record each request's method, path, status and expected result. Perform these
checks manually, without adding a listener/process integration suite:

1. Exercise public discovery, JWKS, auth, registration, token, interaction and
   connection-management paths with their allowed methods and synthetic state.
   Confirm allowed requests reach Users, including its expected authentication
   or validation response. Reject unknown paths and disallowed methods, including
   GET /token returning 405 at the proxy.
2. Through public ingress, deny /graphql, /health, /token/introspection and
   /internal/\*, unknown connection operations, extra auth path segments and
   encoded traversal such as /auth/%2f../internal/operations. Confirm the ALB's
   public fallback returns 404 and private paths never reach an authority handler.
3. On both task-local proxy ports, send conflicting Host, Forwarded and
   X-Forwarded-Host headers. Inspect controlled backend observations to confirm
   Users receives the canonical public host on 8080 and private host on 8081,
   no Forwarded or X-Forwarded-Host, and X-Forwarded-Proto set to https. Do not
   add a public header-echo endpoint or retain credentials in evidence.
4. Send a 16,385-byte public request body and confirm 413. With the ALB's
   target-IP Host header, GET /.well-known/apollo/server-health on each proxy
   port must reach Users with the canonical private host; POST must return 405.
   Confirm public ALB routing does not expose this task-local probe.
5. Through private ingress, exercise GraphQL, probes, introspection, exchange,
   permissions and operations with controlled credentials. Confirm public issuer
   routes such as POST /token are denied there. Also verify private DNS and
   network reachability, including denial from unauthorized networks.

Retain source revisions, exact image digests, rendered-config identity, expected
and observed results, header observations and redacted logs. The earlier local
check used Debian nginx 1.22.1 with a synthetic loopback backend and the Users
route matcher. It is historical evidence only; the committed harness has been
removed. It did not qualify the unselected stage container image or deployed
ALB. Image and assembled ingress qualification remain pending with #10583.

Validation passes with existing Datadog resource and AWS region-attribute
deprecation warnings. No AWS plan was
run: the operator needs approved AWS/backend access, live state, existing service
Doppler tokens and provider credentials. An enabled plan also needs the new
stage token/config and both qualified image digests. Confirm actual DNS, certificate
coverage, listener priorities, private subnet egress and provider permissions.

The root state includes production and other infrastructure. Review the complete
plan for unrelated changes, especially production, Aurora, ClickHouse and provider
drift. A source diff and mocked plan cannot establish that the live plan is clean.
Do not apply to obtain review approval. Production resources, a standalone Auth
service/database, an MCP gateway and an MCP media bucket are outside this change.
