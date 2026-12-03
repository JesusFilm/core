locals {
  mcp_hosts = {
    public = "mcp-nextsteps.stage.central.jesusfilm.org"
    issuer = "auth-nextsteps.stage.central.jesusfilm.org"
    users  = "users-mcp-private.stage.central.jesusfilm.org"
    mcp    = "mcp-private.stage.central.jesusfilm.org"
    owner  = "journeys-mcp-private.stage.central.jesusfilm.org"
    media  = "media-mcp-private.stage.central.jesusfilm.org"
  }
  mcp_trust_variables = [
    "MCP_READ_ISSUER", "MCP_READ_GATEWAY_AUDIENCE", "MCP_READ_ENVIRONMENT", "MCP_READ_PUBLIC_KEY"
  ]
  mcp_participant_variables = {
    users = [
      "USERS_AUTHORIZATION_ENABLED", "USERS_AUTHORIZATION_PRIVATE_ORIGIN", "PG_DATABASE_URL_USERS_AUTH",
      "AUTH_ENVIRONMENT", "AUTH_ISSUER", "AUTH_ADMIN_ORIGIN", "AUTH_AUDIENCE", "AUTH_GATEWAY_URL",
      "AUTH_FIREBASE_PROJECT_ID", "AUTH_COOKIE_KEYS", "AUTH_JWKS", "AUTH_CLIENTS", "AUTH_CIMD_ORIGINS",
      "AUTH_INTROSPECTION_CLIENT_ID", "AUTH_INTROSPECTION_CLIENT_SECRET", "AUTH_OPERATIONS_SECRET",
      "AUTH_EXCHANGE_CLIENT_SECRET", "AUTH_READ_OWNER_SECRET", "AUTH_READ_MEDIA_SECRET",
      "AUTH_READ_GATEWAY_AUDIENCE", "AUTH_PERMISSION_JOURNEYS_SECRET", "AUTH_PERMISSION_USERS_SECRET",
      "AUTH_PERMISSION_MEDIA_SECRET"
    ]
    gateway = concat(local.mcp_trust_variables, [
      "MCP_READS_ENABLED", "MCP_READ_OWNER_URL", "GATEWAY_MCP_INTERNAL_SECRET"
    ])
    journeys = concat(local.mcp_trust_variables, [
      "MCP_READS_ENABLED", "MCP_EDITS_ENABLED", "MCP_READ_AUTHORITY_URL", "MCP_PERMISSION_AUTHORITY_SECRET",
      "JOURNEYS_MCP_INTERNAL_SECRET", "JOURNEYS_MCP_AUTHORITY_SECRET", "MCP_AUTHORING_AUTHORITY_URL",
      "MCP_MEDIA_ENABLED", "MCP_MEDIA_OWNER_URL", "MEDIA_MCP_INTERNAL_SECRET",
      "MCP_IMAGE_UPLOADS_ENABLED", "MCP_VIDEO_UPLOADS_ENABLED", "MCP_IMAGE_GENERATION_ENABLED"
    ])
    media = concat(local.mcp_trust_variables, [
      "MCP_MEDIA_ENABLED", "MCP_READ_AUTHORITY_URL", "MEDIA_MCP_INTERNAL_SECRET",
      "JOURNEYS_ADMIN_URL",
      "MEDIA_MCP_AUTHORITY_SECRET", "MCP_PERMISSION_MEDIA_SECRET",
      "MCP_IMAGE_UPLOADS_ENABLED", "MCP_VIDEO_UPLOADS_ENABLED", "MCP_IMAGE_GENERATION_ENABLED",
      "MCP_MEDIA_UPLOAD_LIMIT", "MCP_GENERATION_POLL_INTERVAL_MS", "MCP_GENERATION_OBSERVATION_MS"
    ])
  }
}

module "mcp_next_steps" {
  source       = "../../../mcps/next-steps/infrastructure"
  enabled      = var.mcp_stage.enabled
  image_digest = var.mcp_stage.image_digest
  replicas     = var.mcp_stage.replicas
  ecs_config = {
    vpc_id          = module.stage.vpc.id
    subnets         = module.stage.vpc.internal_subnets
    cluster_id      = module.stage.ecs_cluster.id
    public_alb_sg   = module.stage.public_alb_security_group_id
    internal_alb_sg = module.stage.internal_alb_security_group_id
  }
  runtime_config = var.mcp_stage.enabled ? data.doppler_secrets.mcp[0].map : {}
  ingress = {
    hosts                  = local.mcp_hosts
    zone_id                = module.route53_stage_central_jesusfilm_org.zone_id
    public_alb_dns         = module.stage.public_alb.dns_name
    internal_alb_dns       = module.stage.internal_alb.dns_name
    internal_alb_arn       = module.stage.internal_alb.arn
    certificate_arn        = aws_acm_certificate_validation.stage.certificate_arn
    public_listener_arn    = module.stage.public_alb.alb_listener.arn
    users_target_group_arn = module.api-users.target_group_arn
    owner_target_group_arn = module.api-journeys-modern.target_group_arn
    media_target_group_arn = module.api-media.target_group_arn
  }
}

data "aws_ssm_parameter" "doppler_mcp_stage_token" {
  count           = var.mcp_stage.enabled ? 1 : 0
  name            = "/terraform/prd/DOPPLER_MCP_NEXTSTEPS_STAGE_TOKEN"
  with_decryption = true
}

provider "doppler" {
  alias         = "mcp_stage"
  doppler_token = var.mcp_stage.enabled ? data.aws_ssm_parameter.doppler_mcp_stage_token[0].value : null
}

data "doppler_secrets" "mcp" {
  provider = doppler.mcp_stage
  count    = var.mcp_stage.enabled ? 1 : 0
  project  = "mcp-nextsteps"
  config   = "stg"
}
