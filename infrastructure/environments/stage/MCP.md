# NextSteps MCP staging infrastructure

Issue #10941 tracks the staging infrastructure under #10153. The operator owns
bootstrap, activation and rollback under #10583.

## Default and bootstrap order

The bootstrap inventory includes the immutable `jfp-mcp-next-steps-stage` ECR
repository with scan-on-push and the persistent log group. While
`mcp_stage.enabled` is false, the plan selects no MCP Doppler reads, task
parameters, tasks, DNS, listener rules, WAF association or participant
configuration. The stage settings have no production consumer.

The unused MCP Doppler provider receives the non-secret `mcp-stage-disabled`
sentinel while the gate is off, because the locked provider requires a non-null
token even with zero selected data sources. This does not authenticate or read
Doppler. Enabling the gate replaces it with the declared SSM token.

1. After review and approval, merge the infrastructure PR to `main` before
   changing live state. Mike checks out that merged revision and uses OpenTofu
   1.11.8 with the existing infrastructure backend and workspace. In that
   authorized checkout, prepare a fresh saved plan targeting only the ECR
   repository and review its complete output:

   ```sh
   tofu -chdir=infrastructure init -lockfile=readonly
   tofu -chdir=infrastructure plan \
     -target=module.stage.module.mcp_next_steps.aws_ecr_repository.mcp \
     -out=mcp-ecr-bootstrap.tfplan
   tofu -chdir=infrastructure show mcp-ecr-bootstrap.tfplan
   ```

   The expected resource change is creation of that repository. After Mike
   approves the saved plan, apply that same file outside Atlantis:

   ```sh
   tofu -chdir=infrastructure apply mcp-ecr-bootstrap.tfplan
   ```

   Keep the plan private and record only redacted results and the approved
   revision in #10583. The log group is outside this first target and is included
   in later rollout plans. A targeted plan gives no assurance
   about other resources in the root.

2. Read `tofu -chdir=infrastructure output -json mcp_stage_repository` after the
   authorized bootstrap. Record the deployed digest and the approved rollback
   digests. Keep automatic image expiry disabled until cleanup can enforce
   protection for both sets of digests. For any manual cleanup, exclude images
   referenced by running or retained task definitions and the recorded rollback
   images. Confirm the rollback digest is present before use.
3. Build and qualify the image from the application feature branch. Its
   `mcps/next-steps/deployment.json` names Nx project
   `mcp-next-steps`, target `mcp-next-steps:build`, bundle
   `dist/mcps/next-steps/main.cjs`, Dockerfile `mcps/next-steps/Dockerfile`, context
   repository root. Publish using the authorized #10583 workflow. This PR adds no
   image publishing or deployment workflow.
4. Record the exact pushed digest, source revision and linux/amd64 qualification.
   The operator can obtain the digest from ECR with
   `aws ecr describe-images --region us-east-2 --repository-name jfp-mcp-next-steps-stage --image-ids imageTag=APPROVED_TAG --query 'imageDetails[0].imageDigest' --output text`.
   Task definitions use `repository_url@sha256:...`, never `latest` or an image tag.
   Qualify the API Users image containing both #10944, the dedicated public OAuth
   listener, and #10946, the embedded authorization configuration fix. Both are
   required before enabling the runtime. Record the Users digest and source
   revision alongside the MCP image evidence. Application images are built from
   `feature/11-12-SC-journeys-mcp`; this infrastructure PR stays based on `main`.
5. Under #10583, verify the existing restricted Users authority role, distinct
   participant credentials and the ledger of migrations applied by the owning
   role. Confirm the deployed images do not use the retired `deletedAt` column
   before applying the guarded column removal. The feature branch's Users
   authorization documentation describes the application contract. Confirm the qualified API Users image trusts the staging
   RDS CA and connects in verify-full mode. Qualify compatible Gateway, Journeys
   and Media images and keep migration credentials out of service tasks.
6. Under #10583 authorization, use a dedicated reviewed PR to set
   `mcp_stage.enabled = true` and the qualified `image_digest` in the committed
   root default, along with any approved non-secret feature inputs. Keep that
   default once applied so future plans cannot revert the rollout. Admission stays
   enabled for the ALB readiness check. Review a fresh plan before activation,
   including the Users public port and additional target group. Users keeps its
   existing 1 GiB budget and ECS waits for target group listener associations.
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
443 listener availability and public rule priorities 200, 201, 210 through 220 and 229.
These are proposals pending operator approval, not a claim of provisioned names.

| Hostname in `stage.central.jesusfilm.org` | Destination                                                                             | Allowed routes                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `mcp-nextsteps`                           | Existing public ALB HTTPS listener, MCP port 4010                                       | POST `/mcp`, GET `/.well-known/oauth-protected-resource/mcp`                                                |
| `auth-nextsteps`                          | Existing public ALB HTTPS listener, Users public OAuth listener on port 8080            | Exact paths and methods from the API Users feature branch’s `AUTHORIZATION.md` and `authorizationRoutes.ts` |
| `users-mcp-private`                       | Existing internal ALB, new HTTPS 443 listener, existing Users target group on port 4002 | GraphQL, private probes, introspection and internal authority routes                                        |
| `mcp-private`                             | Internal HTTPS listener, MCP port 4010                                                  | `/internal/authoring/decision`, `/health`, `/ready`                                                         |
| `journeys-mcp-private`                    | Internal HTTPS listener, existing Journeys target group port 4004                       | `/mcp/*` and private probes                                                                                 |
| `media-mcp-private`                       | Internal HTTPS listener, existing Media target group port 4005                          | `/mcp/*` and private probes                                                                                 |

The private CNAMEs are in public DNS but resolve to the internal ALB's private
addresses. Network isolation comes from the internal ALB and security groups.
Public DNS resolution does not grant network access. No new public owning-API
endpoint is introduced. Gateway retains its existing public hostname and rules,
including its authenticated `/mcp/reads` relay and closed `/mcp/media` relay for new uploads. Existing private API listeners and
federation URLs remain in place.

Issuer rules admit only discovery, JWKS, `/auth` with an optional bounded ID,
`/reg`, `/token`, the named interaction endpoints and the named connection
management endpoints. Regex paths prevent a wildcard from exposing nested
internal routes. Each rule also checks the exact host and allowed methods. A 404
fallback covers both public hosts; the internal HTTPS listener also defaults to 404. Backend authorization remains required.

API Users serves public OAuth directly on port 8080 under #10944. In stage only,
Terraform supplies `USERS_AUTHORIZATION_PUBLIC_PORT=8080` and
`USERS_AUTHORIZATION_GATEWAY_HOST=api-users.stage.internal:4002` as plain task
environment while MCP is enabled. The private authority and Gateway listener
remain on 4002. Normal public requests require the canonical issuer Host; private
OAuth requires the configured private authority Host. The Gateway Host permits
its existing authenticated GraphQL traffic and does not authorize private OAuth.

Both target groups probe `GET /.well-known/apollo/server-health` on their own
traffic port, 8080 for public OAuth and 4002 for private traffic. The application
allows the listener's target-IP Host only for this exact probe, returns 200 only
when ready and 503 while draining or unavailable. Legacy private `/health`
routing remains available. The public ALB path allowlist never exposes either
probe. #10944 owns the public 16 KiB body limit, request timeouts, forwarded-header
protections and shared listener lifecycle. There is no nginx container or proxy
configuration in this composition.

Before enabling, the #10583 operator confirms the staging public ALB has no
other Web ACL association. An ALB can have one ACL. If it has one, revise the
reviewed rule in that ACL before rollout and preserve its protections. With no
existing association, enabling MCP associates the regional ACL before installing
the MCP and issuer forwarding rules. The staging threshold is 300 matching
requests per source IP per five minutes across the two MCP public hosts, scoped
to `/reg`, `/token` and `/auth` (including its supported optional ID). The rule
returns 429 when it limits requests. Unrelated hosts and routes remain allowed
by the ACL. Request sampling is disabled.

Hosted clients may share egress IPs across many users. During #10947, exercise
normal sign-in and token refresh in Claude and ChatGPT. Record CloudWatch
`BlockedRequests` for rule metric `jfp-mcp-next-steps-stage-oauth-rate-limit` and
any observed refresh throttling. Before production, use this evidence and
observed refresh volume to size a separate, higher `/token` limit. The lower
registration and authorization rule should cover `/reg` and `/auth` only, so
refresh requests do not also count against it.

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
Optional `AUTH_CIMD_ORIGINS` in API Users is published to SSM and injected only
when configured. Dynamic client registration can use an empty origins list.

| Setting                                                                                                                          | Proposed value or binding                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| MCP `MCP_HOST`, `MCP_PORT`                                                                                                       | `0.0.0.0`, `4010`                                                                                                                |
| `MCP_PUBLIC_URL`, Users `AUTH_AUDIENCE`                                                                                          | `https://mcp-nextsteps.stage.central.jesusfilm.org/mcp`                                                                          |
| `MCP_ISSUER_URL`, all `MCP_READ_ISSUER`, Users `AUTH_ISSUER`                                                                     | `https://auth-nextsteps.stage.central.jesusfilm.org`                                                                             |
| `MCP_AUTHORITY_URL`, owning APIs' `MCP_READ_AUTHORITY_URL`, Users `USERS_AUTHORIZATION_PRIVATE_ORIGIN`                           | `https://users-mcp-private.stage.central.jesusfilm.org`                                                                          |
| `MCP_GATEWAY_URL`                                                                                                                | `https://api-gateway.stage.central.jesusfilm.org`                                                                                |
| All `MCP_READ_GATEWAY_AUDIENCE`, Users `AUTH_READ_GATEWAY_AUDIENCE`                                                              | `https://api-gateway.stage.central.jesusfilm.org/mcp/reads`                                                                      |
| Users `AUTH_GATEWAY_URL`                                                                                                         | `https://api-gateway.stage.central.jesusfilm.org`                                                                                |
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
The current Media runtime has no `JOURNEYS_ADMIN_URL` consumer. Keep the existing
setting wherever API Journeys or API Users still uses it.
For #10926 staging generation, retain the existing Editor generator settings
`CLOUDFLARE_IMAGES_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_IMAGE_ACCOUNT`.
`MCP_IMAGE_GENERATION_ENABLED` is supplied to both Media and Journeys from the
same feature input. Leave `CLOUDFLARE_WORKERS_AI_TOKEN` unselected for this rollout.
Qualify the media, image upload, video upload and generation providers and
shared flows before enabling the runtime with those features. Optional
unprovisioned Media references are
`CLOUDFLARE_WORKERS_AI_TOKEN`, `YOUTUBE_CAPTIONS_CLIENT_ID`,
`YOUTUBE_CAPTIONS_CLIENT_SECRET`, and `YOUTUBE_CAPTIONS_REFRESH_TOKEN`. Select only
approved populated names with `mcp_stage.media_provider_variables`; this input
rejects other names, with validation owned only by the stage module. Do not add
them to MCP. Media owns its generation polling and observation defaults. File
uploads use the ordinary provider operations, with no MCP upload limit, staging
bucket or upload ticket secret setting.

The committed staging profile selects `authoring`, `edits`, `media`,
`image_uploads`, `video_uploads` and `image_generation` in `mcp_stage.features`.
When the runtime is enabled, Terraform fans the media flags out to Journeys and
Media. Authoring also selects MCP's Firebase identity and authority credentials.
The operator qualifies the participant images and runs the corresponding manual
checks before enabling a feature. Terraform maps `features.image_generation` to
`MCP_IMAGE_GENERATION_ENABLED` in both owners, using their existing credentials.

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

For Admin consent and onboarding, sync the existing `MCP_ISSUER_URL` and
`MCP_PUBLIC_URL` from `journeys-admin/stg` to the staging Vercel deployment.
Do not provision `MCP_MEDIA_INGRESS_URL` in Media or Admin. The stage routing
keeps the existing Media listener private and adds no public Media upload route.

#10957 moves new MCP image and video uploads onto the existing Media GraphQL
allocation and completion operations through Gateway. File bytes go directly
to Cloudflare Images or Mux. The first staging deployment must use qualified
Gateway, Journeys, Users and Media images containing that change. Apply the
additive Media migration `20261209033451_mcp_shared_upload_binding` before the
new Media image starts. Keep `POST /internal/reads/media-upload-check` on the
private Users ingress. Under #10583 and #10947, verify fresh
image and video allocation, direct transfer, readiness and separate attachment
through the shared flow. Keep generation and media-selection qualification in
place. Preserve ordinary provider settings such as Mux's `CORS_ORIGIN` and
shared coordination credentials while their current consumers remain.

The API Users image selected under #10583 must include both #10944 and #10946
and qualify the RDS trust change in [PR #11018](https://github.com/JesusFilm/core/pull/11018).
Infrastructure and disabled bootstrap review can proceed in parallel with these
application changes, but runtime activation must wait for their image
qualification. The upload redesign has separate scope and does not change this
listener contract.

Under #10583, Mike verifies the restricted Users database role and coordinates
agent-table migrations before promotion. The staging AWS/Doppler operator
verifies the scoped MCP Doppler token at its SSM reference and that the enabled
plan resolves the nonblank Users database URL. Record results without values.

SecureString values and Doppler data still enter sensitive OpenTofu state. The
existing encrypted, locked remote backend and access controls remain required.
Do not commit populated tfvars, state, binary plans or secret-bearing output.

## Runtime and IAM

MCP uses the existing stage cluster and private subnets, on standard Fargate
linux/amd64. Its fixed replica count defaults to two and permits two through four.
Each task has 0.5 vCPU and 1 GiB. There is no autoscaler that can silently defeat
the disabled gate. Rolling replacement uses 100% minimum healthy and 200% maximum,
with ECS deployment failure rollback. The ALB probes `/ready`, the grace period
is 60 seconds, deregistration is 30 seconds and the container stop timeout is
60 seconds. The application exposes `/health` on the private route for liveness
checks. ECS has no separate container health check. The application transport
drain is 10 seconds.

Only the public and internal ALB security groups can reach MCP port 4010. Tasks
have no public IP. The security group permits all outbound IPv4 protocols.
Application HTTPS for approved external services and LaunchDarkly uses the
existing private-subnet NAT. The Users extra security group permits only
the public ALB to listener port 8080. While MCP is enabled, Users replaces the
shared internal ECS group with a group allowing only the internal ALB on 4002,
with the same outbound access. Keeping the shared group would also allow the
internal ALB to reach 8080 because security-group permissions are additive.
Disabling MCP restores the shared internal group. The public target group attaches directly to the
application container's 8080 mapping. The application container also retains its
4002 mapping. The existing Datadog and log-router containers remain unchanged.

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
Use the pinned binary and verify its platform archive against the release's
published SHA256SUMS. Retain the repository provider lock unchanged.

Run from the repository root:

```sh
tofu -chdir=infrastructure fmt -check -recursive
tofu -chdir=infrastructure init -backend=false -lockfile=readonly
tofu -chdir=infrastructure validate
tofu -chdir=infrastructure test \
  -filter=tests/mcp.tftest.hcl \
  -filter=tests/mcp-stage.tftest.hcl \
  -filter=tests/ecs-optional-doppler.tftest.hcl
```

Also format the scoped MCP/API module folders. The same commands run in the MCP infrastructure GitHub Actions workflow. The
mocked plans cover bootstrap isolation, enabled stage with the actual Users
module, ingress and replicas, public route allowlists,
Firebase-backed authoring, optional Doppler settings, missing images, production
rejection, replica limits, required-secret rejection and plain-environment/secret
separation. Stage service qualification requires separate operator evidence.
MCP application checks follow #10799 and the feature branch’s
`mcps/next-steps/TESTING.md`. The mocked plans check configuration without
listeners or service processes.

### Manual Users ingress qualification

Under #10583, qualify the Users image containing #10944 and #10946 with the MCP
image. Record each request's method, path, status and expected result, using
synthetic state and controlled credentials. Keep live network checks with the
operator; the mocked plans do not start listeners.

1. Exercise public discovery, JWKS, auth, registration, token, interaction and
   connection-management paths with allowed methods. Reject unknown paths and
   disallowed methods. Confirm the ALB fallback returns 404 for private paths,
   including `/graphql`, `/health`, `/token/introspection` and `/internal/*`.
   Verify the consent completion, banner setup and rename routes against the
   application image. Verify the retired connection delete path returns 404.
   Confirm the scoped OAuth rate rule with an operator-approved staging check
   and verify unrelated stage hosts and paths are unaffected.
2. Exercise conflicting Host, Forwarded and X-Forwarded-Host values on 8080.
   Confirm canonical issuer enforcement, HTTPS issuer construction and existing
   forwarded-header protections. Send a 16,385-byte body and confirm 413.
3. With the ALB target-IP Host, verify GET `/.well-known/apollo/server-health`
   on each listener returns 200 only when ready, and 503 during drain or
   unavailability. Other methods and paths must not gain the Host exception.
   Confirm public ingress does not expose the task-local probe.
4. Through private ingress on 4002, exercise authenticated GraphQL, legacy
   `/health`, introspection, exchange, permissions and operations. Verify the
   existing Gateway subgraph Host still works for GraphQL, cannot authorize
   private OAuth, and public issuer routes such as POST `/token` are denied.
5. Confirm port 8080 is reachable only from the public ALB security group and
   port 4002 keeps its existing private network access. Verify bind failure,
   unavailable-listener and shutdown behavior on the qualified image.

Retain source revisions, exact image digests, expected and observed results, and
redacted logs under #10583. No live ingress qualification is implied by this PR.

### Stage native OAuth and Gateway rollout

The [stage rollout issue](https://github.com/JesusFilm/core/issues/11058) owns
this sequence. Use the approved API Users and Gateway builds from the
[application fix](https://github.com/JesusFilm/core/issues/11057). The Gateway
candidate must load its production config and pass a container health check
with its runtime dependencies before promotion. The release owner runs the
live steps in the existing stage AWS and Doppler contexts.

1. **Record the rollback points.** In `us-east-2`, identify the current
   task-definition ARN and running app-container image digest for both stage
   services. Save the last qualified rollback revision and immutable image
   digest for each and make sure those digests are still available in ECR.
   A task definition that uses `:latest` cannot reproduce a rollback by
   itself. Keep any known-good Gateway pin until the replacement is qualified.

   Use the service task-definition ARN and the active task ARNs in these
   read-only checks:

   ```sh
   aws ecs describe-services --region us-east-2 \
     --cluster jfp-ecs-cluster-stage \
     --services api-users-stage-service api-gateway-stage-service \
     --query 'services[].{service:serviceName,taskDefinition:taskDefinition}'
   aws ecs describe-task-definition --region us-east-2 \
     --task-definition TASK_DEFINITION_ARN \
     --query 'taskDefinition.containerDefinitions[?essential].{name:name,image:image}'
   aws ecs describe-tasks --region us-east-2 \
     --cluster jfp-ecs-cluster-stage --tasks RUNNING_TASK_ARN \
     --query 'tasks[].containers[?imageDigest!=null].{name:name,digest:imageDigest}'
   ```

   Get running task ARNs from ECS or `aws ecs list-tasks` for each service.
   Compare the app containers `jfp-api-users-stage-app` and
   `jfp-api-gateway-stage-app`, and check all active replicas. Record the
   inputs and digests that explain any difference between the task definition
   and the running image. The checked-in Gateway task definition selects its
   ECR `:latest`; the December 11 hold must be confirmed against live state.

2. **Configure API Users.** In Doppler project `api-users`, config `stg`, set
   `AUTH_CIMD_ORIGINS` to the comma-separated text
   `https://chatgpt.com,https://claude.ai`. Use the origins as shown. The
   existing `DOPPLER_API_USERS_STAGE_TOKEN` must select this config. Leave
   development and production unchanged.

   From the reviewed `main` revision and existing backend, review a fresh
   stage plan scoped to API Users. Expect the optional SecureString at
   `/ecs/api-users/stage/AUTH_CIMD_ORIGINS` and one matching ECS secret
   reference in a new API Users task revision. The apply can start an API
   Users deployment. Verify the image it will pull and resolve unrelated
   plan changes before applying the approved saved plan. Keep the plan
   and full task configuration private. Record the reference, task revision
   and image digest without credential values.

3. **Roll out both approved builds.** The
   [stage API workflow](../../../.github/workflows/api-deploy-stage.yml)
   selects API Users and Gateway after the approved application revision
   reaches `stage`. Confirm API Users is healthy on the task revision with
   the CIMD setting. Compare the app-container digest on every running task
   with the approved API Users digest published to stage ECR for that
   application revision. If the workflow skipped API Users or the digests
   differ, deploy the approved task revision that references the qualified
   image and CIMD setting. Record the matching digests before testing OAuth.

   The
   [Gateway stage workflow](../../../.github/workflows/api-gateway-stage-worker.yml)
   publishes the commit tag and `:latest`, then forces a deployment of
   the service's current task definition. When the service is pinned, confirm
   `:latest` resolves to the qualified image. Find the active unpinned task
   definition that Terraform expects and point the service at that revision:

   ```sh
   aws ecs update-service --region us-east-2 \
     --cluster jfp-ecs-cluster-stage --service api-gateway-stage-service \
     --task-definition ACTIVE_UNPINNED_GATEWAY_TASK_DEFINITION_ARN
   ```

   The December recovery reused `jfp-api-gateway-stage:86` and retained the
   pinned `:87` for rollback. Check the current revision and image before
   following that example. Verify the running Gateway digest, `/readiness`,
   normal GraphQL, and MCP reads after the rollout stabilizes.

4. **Verify discovery and the two clients.** The
   [OAuth discovery endpoint](https://auth-nextsteps.stage.central.jesusfilm.org/.well-known/oauth-authorization-server)
   should advertise `client_id_metadata_document_supported: true`,
   registration and `S256`. From the deployed API Users network, verify a
   successful HTTPS JSON response with the matching `client_id` from each
   document. Use the existing approved ECS Exec or equivalent network probe
   and record status and document identity only.
   - [Codex metadata](https://chatgpt.com/oauth/codex/client.json)
   - [Claude Code metadata](https://claude.ai/oauth/claude-code-client-metadata)

   Connect Codex and Claude Code fresh to
   `https://mcp-nextsteps.stage.central.jesusfilm.org/mcp`. For each client,
   request `journeys:read` and `journeys:edit`. Test both access modes using
   an approved test account and a disposable journey. Choose and approve access
   on the Next Steps Connect an agent page. Confirm `journeys_list` only
   returns accessible journeys, an edit succeeds with View and edit, and an
   edit is denied with View only. Record the client version, access mode,
   image digests and results in the stage rollout issue.

If either service fails qualification, stop the rollout and restore its
last qualified task configuration with the app image pinned to its immutable
digest through the approved stage deployment process.

For API Users, register a copy of the qualified task definition with the app
container's image set to the approved ECR `repository@sha256:digest`. Point the
staging service at that revision. Terraform manages the service's task definition
and uses `jfp-api-users-stage:latest` for the app image. Hold Terraform applies
that update the service until `:latest` is qualified for use again. The next
apply that reconciles the service will return it to `:latest`.

If the allowlist also needs rollback, restore the previous Doppler setting and
review a fresh plan scoped to the staging SSM parameter. Review the plan for
parameter changes only. If the previous setting was absent, deploy a pinned
revision that omits the parameter reference and wait for it to stabilize before
removing the parameter. If restoring a value, deploy the pinned revision after
the parameter update so the new tasks read the restored value at startup.
[Amazon ECS parameter injection](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-ssm-paramstore.html)

```sh
aws ecs update-service --region us-east-2 \
  --cluster jfp-ecs-cluster-stage --service api-users-stage-service \
  --task-definition QUALIFIED_USERS_TASK_DEFINITION_ARN --force-new-deployment
```

Wait for the service to stabilize. Confirm every replacement task uses the
approved rollback digest and verify the restored allowlist behavior.

Confirm service health and normal GraphQL after rollback, record the remaining
MCP blocker, and keep diagnostic output free of tokens, callback URLs and
connection credentials.

### Rollback sequence

Before activation, retain the last qualified participant revisions and digests,
MCP digest, and reviewed inputs. On failure, stop new test admission and drain MCP
under #10583 authorization. Roll back through a dedicated reviewed PR that sets
the committed root `mcp_stage` default to disabled. Review the fresh plan before
applying it. Disable removes MCP tasks, public ingress, extra participant
settings and runtime SSM parameters while preserving the ECR repository and
its images, logs until normal retention expires, and the private Users port 4002.

The public Users target group has a 30-second deregistration delay. Check that
old Users tasks have stopped and their interfaces are detached before retrying
cleanup. Both dedicated security groups allow 30 minutes for deletion. A
partial rollback can require a second apply after the rollout and target drain
complete. Refresh the plan before retrying. Keep the qualified Users image while
the gate remains enabled. Restore earlier compatible image digests when needed
after disable, and confirm private health and ordinary Gateway GraphQL. Confirm
the migration ledger and schema compatibility before rolling any consumer back.

### Operator plan evidence

The December 9 saved plan is stale since #10978 added the staging Users migration
task. Keep it only as historical evidence. Do not use Atlantis to apply this
bootstrap. A shared-root plan can include unrelated changes such as the
production Arclight scale-up or Languages health checks. While root drift is
unresolved, do not run a broad apply. For later authorized staging operations,
review all actions against current `main` and reconcile or exclude unrelated
changes under #10583 before applying. Record only sanitized results.

Validation and mocked tests need no backend or live credentials. The staging
operator qualifies DNS, certificate coverage, WAF association, listener
priorities, private egress, SSM references and provider permissions for the
actual candidate. Production changes, a standalone Auth service/database, a
separate MCP gateway and an MCP media bucket are outside this rollout.
