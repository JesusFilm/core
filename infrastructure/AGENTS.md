# Infrastructure (Terraform / AWS)

## Terraform files

Applies to Terraform files (`.tf`, `.tfvars`, `.hcl`).

- Organize resources into reusable modules; no hardcoded values — use variables.
- Structure files into logical sections: main configuration, variables, outputs, modules.
- State lives in a remote backend with locking and encryption; workspaces separate environments.
- Lock provider versions.
- Never commit secrets; sensitive values come from a secrets manager or environment variables.
- Run `terraform fmt` and `terraform validate` before committing; `terraform plan` runs in CI.
- Tag all resources for tracking and cost management.
- Use variable `validation` blocks to reject bad inputs.

## Doppler tokens

A Service's Doppler Token (see `GLOSSARY.md`) is read from SSM at
`/terraform/prd/DOPPLER_<SERVICE>_<ENV>_TOKEN` (`data.tf`,
`environments/*/data.tf`), but it is kept in Doppler, as a secret in the
`terraform` project's config that syncs to `/terraform/prd/`. Doppler's AWS
Parameter Store sync writes it to SSM, authenticating as the Doppler writer IAM
user `jfp-doppler-integration` (`resources/doppler/main.tf`).

To add one:

1. Create a read-only service token on the Service's own Doppler config (for
   example `plausible` → `stg_ecs`).
2. Add it to the Doppler `terraform` project as
   `DOPPLER_<SERVICE>_<ENV>_TOKEN`.
3. Once the sync has run, check the parameter exists in `us-east-2` as a
   `SecureString`.

Never create or edit the parameter with `aws ssm put-parameter`: a hand-written
value is overwritten by the sync or drifts from Doppler.
