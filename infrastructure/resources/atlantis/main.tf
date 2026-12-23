
resource "aws_iam_access_key" "jfp_terraform_user_access_key" {
  user = data.aws_iam_user.jfp_terraform_user.user_name
}

locals {
  web_password_parameter = "/terraform/prd/ATLANTIS_WEB_PASSWORD"
}

# A warning here means the parameter is missing. Do not apply until it is gone:
# the Atlantis task cannot start without the password.
check "web_password_exists" {
  data "aws_ssm_parameter" "atlantis_web_password" {
    name            = local.web_password_parameter
    with_decryption = false
  }

  assert {
    condition     = data.aws_ssm_parameter.atlantis_web_password.type == "SecureString"
    error_message = "${local.web_password_parameter} must be a SecureString."
  }
}

resource "aws_iam_role_policy" "read_web_password" {
  name = "AtlantisReadWebPassword"
  role = module.atlantis.task_role_name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameters"
      Resource = "arn:aws:ssm:us-east-2:${data.aws_caller_identity.current.account_id}:parameter${local.web_password_parameter}"
    }]
  })
}

module "atlantis" {
  source  = "terraform-aws-modules/atlantis/aws"
  version = "~> 3.0"

  name = "atlantis"
  # Pinned to first stable Atlantis release built after HashiCorp's
  # release-signing GPG key expired (2026-04-18). Earlier images (including
  # the previously floating :latest) trust the now-expired key and fail
  # terraform downloads with "openpgp: key expired". See
  # https://github.com/runatlantis/atlantis/issues/6405.
  atlantis_version = "v0.43.0"
  # user needed because of https://github.com/runatlantis/atlantis/issues/2221
  # this is atlantis user per the official docker image
  user = "100:1000"

  custom_environment_variables = [
    {
      name : "ATLANTIS_REPO_CONFIG_JSON",
      value : jsonencode(yamldecode(file("${path.module}/server-atlantis.yaml"))),
      }, {
      # Default all repos/projects to OpenTofu. Avoids the HashiCorp
      # release-signing GPG key (expired 2026-04-18), which breaks Terraform
      # binary downloads with "openpgp: key expired". OpenTofu downloads via
      # tofudl using its own signing key. The repo config has no distribution
      # field, so this server flag is the correct place to set the default.
      # See https://github.com/runatlantis/atlantis/issues/6405.
      name : "ATLANTIS_DEFAULT_TF_DISTRIBUTION"
      value : "opentofu"
      }, {
      name : "AWS_ACCESS_KEY_ID"
      value : resource.aws_iam_access_key.jfp_terraform_user_access_key.id
      }, {
      name : "AWS_SECRET_ACCESS_KEY"
      value : resource.aws_iam_access_key.jfp_terraform_user_access_key.secret
      }, {
      name : "ATLANTIS_WEB_BASIC_AUTH"
      value : "true"
      }, {
      name : "ATLANTIS_WEB_USERNAME"
      value : "atlantis"
    }
  ]

  # ECS reads the password when a task starts, so a new value needs a new
  # deployment of the service.
  custom_environment_secrets = [
    {
      name : "ATLANTIS_WEB_PASSWORD"
      valueFrom : local.web_password_parameter
    }
  ]

  # ephemeral storage, needed because the EFS storage
  # gets created with root-owned directories
  enable_ephemeral_storage = true

  # VPC
  vpc_id             = data.aws_vpc.vpc.id
  cidr               = data.aws_vpc.vpc.cidr_block
  private_subnet_ids = data.aws_subnets.internal_subnets.ids
  public_subnet_ids  = data.aws_subnets.public_subnets.ids

  # DNS
  route53_zone_name = data.aws_route53_zone.route53_central_jesusfilm_org.name

  # ACM
  certificate_arn = data.aws_acm_certificate.acm_central_jesusfilm_org.arn

  # ECS
  ecs_cluster_id  = data.aws_ecs_cluster.ecs_cluster.id
  ecs_task_cpu    = 512
  ecs_task_memory = 1024

  # Atlantis
  atlantis_github_user           = "jesus-film-bot"
  atlantis_github_user_token     = data.aws_ssm_parameter.atlantis_github_user_token.value
  atlantis_github_webhook_secret = data.aws_ssm_parameter.atlantis_github_webhook_secret.value
  atlantis_repo_allowlist        = ["github.com/JesusFilm/*"]

  # GitHub
  # Listener rules live in ingress.tf; the module's own rules only matter when
  # the load balancer does the authentication.
  allow_unauthenticated_access = false
  allow_github_webhooks        = true
}
