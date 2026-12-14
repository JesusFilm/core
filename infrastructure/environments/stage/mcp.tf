locals {
  mcp_users_public_port = 8080
  mcp_hosts = {
    public = "mcp-nextsteps.stage.central.jesusfilm.org"
    issuer = "auth-nextsteps.stage.central.jesusfilm.org"
    users  = "users-mcp-private.stage.central.jesusfilm.org"
    mcp    = "mcp-private.stage.central.jesusfilm.org"
    owner  = "journeys-mcp-private.stage.central.jesusfilm.org"
    media  = "media-mcp-private.stage.central.jesusfilm.org"
  }
  mcp_gateway_origin = "https://api-gateway.stage.central.jesusfilm.org"
  mcp_trust_environment = {
    MCP_READ_ISSUER           = "https://${local.mcp_hosts.issuer}"
    MCP_READ_GATEWAY_AUDIENCE = "${local.mcp_gateway_origin}/mcp/reads"
    MCP_READ_ENVIRONMENT      = "stage"
  }
  mcp_media_features = {
    MCP_MEDIA_ENABLED            = tostring(var.mcp_stage.features.media)
    MCP_IMAGE_UPLOADS_ENABLED    = tostring(var.mcp_stage.features.image_uploads)
    MCP_VIDEO_UPLOADS_ENABLED    = tostring(var.mcp_stage.features.video_uploads)
    MCP_IMAGE_GENERATION_ENABLED = tostring(var.mcp_stage.features.image_generation)
  }
  mcp_plain_environment = merge(local.mcp_trust_environment, {
    MCP_HOST                   = "0.0.0.0"
    MCP_PUBLIC_URL             = "https://${local.mcp_hosts.public}/mcp"
    MCP_ISSUER_URL             = "https://${local.mcp_hosts.issuer}"
    MCP_AUTHORITY_URL          = "https://${local.mcp_hosts.users}"
    MCP_GATEWAY_URL            = local.mcp_gateway_origin
    MCP_AUTH_MODE              = "granted-reads"
    MCP_AUTHORING_ENABLED      = tostring(var.mcp_stage.features.authoring)
    MCP_AUTHORING_INTERNAL_URL = "https://${local.mcp_hosts.mcp}/internal/authoring/decision"
  })
  mcp_participant_environment = {
    users = {
      USERS_AUTHORIZATION_ENABLED        = "true"
      USERS_AUTHORIZATION_PUBLIC_PORT    = tostring(local.mcp_users_public_port)
      USERS_AUTHORIZATION_GATEWAY_HOST   = "api-users.stage.internal:4002"
      USERS_AUTHORIZATION_PRIVATE_ORIGIN = "https://${local.mcp_hosts.users}"
      AUTH_ENVIRONMENT                   = "stage"
      AUTH_ISSUER                        = "https://${local.mcp_hosts.issuer}"
      AUTH_AUDIENCE                      = "https://${local.mcp_hosts.public}/mcp"
      AUTH_GATEWAY_URL                   = "${local.mcp_gateway_origin}/graphql"
      AUTH_READ_GATEWAY_AUDIENCE         = "${local.mcp_gateway_origin}/mcp/reads"
      AUTH_CLIENTS                       = jsonencode(var.mcp_stage.auth_clients)
      AUTH_INTROSPECTION_CLIENT_ID       = var.mcp_stage.introspection_client_id
    }
    gateway = merge(local.mcp_trust_environment, {
      MCP_READS_ENABLED  = "true"
      MCP_READ_OWNER_URL = "https://${local.mcp_hosts.owner}/mcp/reads"
    })
    journeys = merge(local.mcp_trust_environment, local.mcp_media_features, {
      MCP_READS_ENABLED           = "true"
      MCP_EDITS_ENABLED           = tostring(var.mcp_stage.features.edits)
      MCP_READ_AUTHORITY_URL      = "https://${local.mcp_hosts.users}"
      MCP_AUTHORING_AUTHORITY_URL = "https://${local.mcp_hosts.mcp}/internal/authoring/decision"
      MCP_MEDIA_OWNER_URL         = "https://${local.mcp_hosts.media}/mcp/media-sources"
    })
    media = merge(local.mcp_trust_environment, local.mcp_media_features, {
      MCP_READ_AUTHORITY_URL = "https://${local.mcp_hosts.users}"
    })
  }
  mcp_participant_variables = {
    users = [
      "PG_DATABASE_URL_USERS_AUTH", "AUTH_ADMIN_ORIGIN", "AUTH_FIREBASE_PROJECT_ID",
      "AUTH_COOKIE_KEYS", "AUTH_JWKS", "AUTH_INTROSPECTION_CLIENT_SECRET", "AUTH_OPERATIONS_SECRET",
      "AUTH_EXCHANGE_CLIENT_SECRET", "AUTH_READ_OWNER_SECRET", "AUTH_READ_MEDIA_SECRET",
      "AUTH_PERMISSION_JOURNEYS_SECRET", "AUTH_PERMISSION_MEDIA_SECRET"
    ]
    gateway = ["MCP_READ_PUBLIC_KEY", "GATEWAY_MCP_INTERNAL_SECRET"]
    journeys = [
      "MCP_READ_PUBLIC_KEY", "MCP_PERMISSION_AUTHORITY_SECRET", "JOURNEYS_MCP_INTERNAL_SECRET",
      "JOURNEYS_MCP_AUTHORITY_SECRET", "MEDIA_MCP_INTERNAL_SECRET"
    ]
    media = [
      "MCP_READ_PUBLIC_KEY", "MEDIA_MCP_INTERNAL_SECRET",
      "MEDIA_MCP_AUTHORITY_SECRET", "MCP_PERMISSION_MEDIA_SECRET"
    ]
  }
}

module "mcp_next_steps" {
  source            = "../../../mcps/next-steps/infrastructure"
  enabled           = var.mcp_stage.enabled
  image_digest      = var.mcp_stage.image_digest
  replicas          = var.mcp_stage.replicas
  users_public_port = local.mcp_users_public_port
  ecs_config = {
    vpc_id          = module.stage.vpc.id
    subnets         = module.stage.vpc.internal_subnets
    cluster_id      = module.stage.ecs_cluster.id
    public_alb_sg   = module.stage.public_alb_security_group_id
    internal_alb_sg = module.stage.internal_alb_security_group_id
  }
  plain_environment = local.mcp_plain_environment
  runtime_config    = var.mcp_stage.enabled ? data.doppler_secrets.mcp[0].map : {}
  ingress = {
    hosts                  = local.mcp_hosts
    zone_id                = module.route53_stage_central_jesusfilm_org.zone_id
    public_alb_dns         = module.stage.public_alb.dns_name
    public_alb_arn         = module.stage.public_alb.arn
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
  doppler_token = var.mcp_stage.enabled ? data.aws_ssm_parameter.doppler_mcp_stage_token[0].value : "mcp-stage-disabled"
}

data "doppler_secrets" "mcp" {
  provider = doppler.mcp_stage
  count    = var.mcp_stage.enabled ? 1 : 0
  project  = "mcp-nextsteps"
  config   = "stg"
}
