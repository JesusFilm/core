# Infrastructure

The platform substrate the product contexts run on: the Terraform/OpenTofu estate (AWS, one account, `us-east-2`) that defines the Environments, the shared network/compute substrate, and each Service's runtime — plus the Atlantis workflow that changes it. Owns no product entities; its domain is Environments, Services, and the machinery that provisions them.

## Language

### Estate & workflow

**Estate**:
The whole Terraform-managed footprint, held in four independent states: the main `infrastructure` state (everything product-facing) and the three Bootstrap States. All are OpenTofu, not HashiCorp Terraform (a deliberate distribution switch — see the Atlantis pinning notes).
_Avoid_: "the terraform" (ambiguous — four states, and the binary is OpenTofu)

**Atlantis**:
The PR-driven plan/apply workflow: every change to `*.tf` (including per-Service Infrastructure Folders) is planned on the pull request and applied only when mergeable, approved, and undiverged. Atlantis itself is a Bootstrap State, running on ECS as the GitHub user `jesus-film-bot`.

**Bootstrap State**:
One of the three standalone states under `infrastructure/resources/` that exist so the main state can: the state bucket itself (`terraform`), the Atlantis server (`atlantis`), and the Doppler writer IAM user (`doppler`). Each is its own Atlantis project.
_Avoid_: "resources" (collides with the generic Terraform word and with `apps/resources`)

### Environments & substrate

**Environment**:
A named deployment target with its own VPC, CIDR, and domain: `prod` (`*.central.jesusfilm.org`) and `stage` (`*.stage.central.jesusfilm.org`). Both live in the same AWS account and region, separated only by VPC. Not to be confused with Vercel preview deployments or Doppler configs, which have their own environment notions.
_Avoid_: staging (the environment is named `stage`), dev (no AWS dev environment exists)

**Substrate**:
The shared per-Environment foundation produced by the `modules/aws` composite — VPC, public and internal ALBs, security groups, the ECS cluster, and the private DNS zone — consumed by every Service via an ECS Config.
_Avoid_: "the network module" (it also owns the cluster and load balancers)

**ECS Config**:
The bundle of substrate references (`public_ecs_config` / `internal_ecs_config`) an Environment hands to each Service: which subnets, security group, ALB, cluster, and DNS zone it plugs into. Choosing between the two _is_ choosing the Service's exposure.

**Naming Convention (`jfp-`)**:
AWS resources are named `jfp-<thing>-<env>` (`jfp` = Jesus Film Project), e.g. `jfp-public-alb-prod`, `jfp-ecs-cluster-stage`.

### Services

**Service**:
A deployable workload running on ECS Fargate in each Environment: the six subgraph APIs, Arclight, and Plausible. Its infrastructure lives in its own Infrastructure Folder; its container image is deployed by GitHub Actions, not by Terraform. Plausible is the exception on both counts: no code in this repo, so its folder is `infrastructure/modules/plausible`, and it runs the published upstream image pinned by tag (and on ARM64, the only Graviton Service so far).
_Avoid_: app (ambiguous — most `apps/*` deploy to Vercel, not ECS)

**Infrastructure Folder**:
The `infrastructure/` directory inside a Service's own project (e.g. `apis/api-media/infrastructure`) declaring its Service Config and calling the shared `ecs-task` module. The Environment stacks reference these folders by relative path, so per-Service infra lives with the Service but is planned/applied as part of the main state.

**Service Config**:
A Service's runtime shape — CPU, memory, desired count, port, health check, autoscaling — defined in its Infrastructure Folder.

**Public Service / Internal Service**:
A Service's exposure class. Public Services (`api-gateway`, `arclight`, `plausible`) sit behind the public ALB and real hostnames; Internal Services (the other five APIs) sit behind the internal ALB and are reachable only inside the VPC as `<name>.service.internal`. Plausible's prod hostname (`analytics.jesusfilm.org`) is the one public hostname whose DNS is in Cloudflare rather than Route53 and whose certificate is a per-hostname ACM certificate validated there by hand.
_Avoid_: external/private (say Public/Internal to match the ALB names)

**Deploy Surface**:
Where a deployable actually runs — ECS (the Services), Vercel (the Next.js frontends, deployed by GitHub Actions with Vercel's own git integration disabled), or Cloudflare Workers (`workers/*`). Terraform owns only the ECS surface. Arclight is intentionally dual-surface: ECS and Vercel.

### Shared stateful resources

**Core Database**:
The one Aurora PostgreSQL cluster per Environment (`jfp-core`) that all the Services' databases live in; its connection URL is published into Doppler, not consumed as a Terraform output.
_Avoid_: "the RDS" / per-service database (there is one cluster, many logical databases)

**Core ClickHouse**:
One shared ClickHouse Cloud service per Environment (`jfp-clickhouse-<env>`, module `modules/clickhouse/service`; formerly `jfp-short-links-<env>`), one database per tenant: `redirects` holds the short-link scan events the redirect Worker inserts and api-media reads; `plausible_events_db` is Plausible Analytics' event store. Terraform manages the service only: its address and admin password are published into Doppler (`core` project, `SHORT_LINKS_CLICKHOUSE_URL`, `SHORT_LINKS_CLICKHOUSE_ADMIN_PASSWORD`; the keys kept their prefix); databases, tables and the per-tenant users (`short_links_writer`, `short_links_reader`, `plausible`, each confined to its database, Plausible's under a settings profile that caps its memory) come from the runbooks in `workers/short-links-redirect/README.md` and `modules/plausible/README.md`. It accepts connections from anywhere because Cloudflare Workers have no fixed egress addresses. One replica, so a Cloud restart or upgrade is downtime for both tenants at once.
_Avoid_: "the short-links ClickHouse" (it is shared)

**Doppler Token**:
The per-Service, per-Environment secret handle: Terraform reads it from SSM (`/terraform/prd/DOPPLER_<SERVICE>_<ENV>_TOKEN`) and passes it to the task, which pulls its env vars from Doppler at runtime. Secrets never live in Terraform state or task definitions. SSM is not where the token is kept: it is a secret in the Doppler `terraform` project (the config that syncs to `/terraform/prd/`), and Doppler's AWS Parameter Store sync writes it to SSM, authenticating as the Doppler writer IAM user (`jfp-doppler-integration`). Adding one: create a read-only service token on the Service's own Doppler config (e.g. `plausible` → `stg_ecs`), add it to the `terraform` project as `DOPPLER_<SERVICE>_<ENV>_TOKEN`, and once the sync has run check the parameter exists in `us-east-2` as a `SecureString`. Never create or edit the parameter with `aws ssm put-parameter`: a hand-written value is overwritten by the sync or drifts from Doppler.

**Bastion**:
The SSH jump host (`bastion.central.jesusfilm.org`) for reaching internal resources (the Core Database, Redis); access is an IP allowlist of named individuals.

### Terminology traps

**`api-journeys-modern`**:
The Environment stacks name the journeys Service module `api-journeys-modern`, but it sources `apis/api-journeys/infrastructure` — the same deployable the rest of the repo calls `api-journeys`. One Service, two names; prefer `api-journeys` and treat `-modern` as the gateway/subgraph label.

**Nested environment modules**:
`module "prod"` at the root sources `environments/prod`, which itself contains a `module "prod"` sourcing `modules/aws`. "The prod module" is ambiguous — say the _Environment stack_ (outer) or the _Substrate_ (inner).

**Environment (overloaded)**:
AWS Environments (`prod`/`stage`), Doppler configs, and Vercel environments (production/preview) are three different partitions that only loosely align. Name the system when it matters.
