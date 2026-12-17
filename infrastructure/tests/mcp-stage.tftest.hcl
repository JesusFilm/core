mock_provider "aws" {
  mock_resource "aws_lb_listener" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/mock/1234567890123456/1234567890123456"
    }
  }
  mock_resource "aws_alb_listener" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/users/1234567890123456/1234567890123456"
    }
  }
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-2:123456789012:certificate/12345678-abcd-1234-abcd-123456789012"
    }
  }
  mock_resource "aws_alb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users/1234567890123456"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/mock"
    }
  }
  mock_resource "aws_security_group" {
    defaults = { id = "sg-0123456789abcdef4" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = {
      arn = "arn:aws:ecs:us-east-2:123456789012:task-definition/mock:1"
    }
  }
  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mcp/1234567890123456"
    }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-2:123456789012:regional/webacl/mock/12345678-abcd-1234-abcd-123456789012"
    }
  }
  mock_data "aws_ssm_parameter" {
    defaults = { value = "synthetic" }
  }
  mock_data "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
}

# Keep the Users and MCP modules real in both stage plans.
override_data {
  target = module.api-users.module.ecs-task.data.doppler_secrets.app
  values = {
    map = { for name in [
      "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "EXAMPLE_EMAIL_TOKEN",
      "GATEWAY_HMAC_SECRET", "GOOGLE_APPLICATION_JSON", "INTEROP_TOKEN",
      "JESUS_FILM_PROJECT_VERIFY_URL", "JOURNEYS_ADMIN_URL", "NAT_ADDRESSES",
      "PG_DATABASE_URL_USERS", "REDIS_PORT", "REDIS_URL",
      "SMTP_URL", "PG_DATABASE_URL_USERS_AUTH", "AUTH_ADMIN_ORIGIN",
      "AUTH_FIREBASE_PROJECT_ID", "AUTH_COOKIE_KEYS", "AUTH_JWKS",
      "AUTH_INTROSPECTION_CLIENT_SECRET", "AUTH_OPERATIONS_SECRET", "AUTH_EXCHANGE_CLIENT_SECRET",
      "AUTH_READ_OWNER_SECRET", "AUTH_READ_MEDIA_SECRET", "AUTH_PERMISSION_JOURNEYS_SECRET",
      "AUTH_PERMISSION_MEDIA_SECRET"
    ] : name => "synthetic" }
  }
}

mock_provider "clickhouse" {}

override_module {
  target = module.stage
  outputs = {
    vpc = {
      id                   = "vpc-0123456789abcdef0"
      internal_subnets     = ["subnet-0123456789abcdef0"]
      public_subnets       = ["subnet-0123456789abcdef1"]
      db_subnet_group_name = "mock"
    }
    cidr                             = "10.11.0.0/16"
    public_alb_security_group_id     = "sg-0123456789abcdef0"
    internal_alb_security_group_id   = "sg-0123456789abcdef1"
    private_rds_security_group_id    = "sg-0123456789abcdef2"
    public_bastion_security_group_id = "sg-0123456789abcdef3"
    route53_private_zone_id          = "Z0000000000000"
    ecs_cluster                      = { id = "arn:aws:ecs:us-east-2:123456789012:cluster/mock", name = "mock" }
    ecs = {
      public_ecs_security_group_id   = "sg-0123456789abcdef0"
      internal_ecs_security_group_id = "sg-0123456789abcdef1"
      ecs_cluster                    = { id = "arn:aws:ecs:us-east-2:123456789012:cluster/mock", name = "mock" }
    }
    public_alb = {
      arn          = "arn:aws:elasticloadbalancing:us-east-2:123456789012:loadbalancer/app/public/1234567890123456"
      dns_name     = "public.example.test"
      alb_listener = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/public/1234567890123456/1234567890123456" }
    }
    internal_alb = {
      arn          = "arn:aws:elasticloadbalancing:us-east-2:123456789012:loadbalancer/app/private/1234567890123456"
      dns_name     = "private.example.test"
      alb_listener = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/private/1234567890123456/1234567890123456" }
    }
  }
}
override_module {
  target  = module.route53_stage_central_jesusfilm_org
  outputs = { zone_id = "Z0000000000000" }
}
override_module {
  target = module.postgresql
  outputs = {
    aws_rds_cluster = { endpoint = "db.example.test", port = 5432, master_username = "mock", id = "mock" }
    random_password = { result = "synthetic" }
  }
}
override_module {
  target  = module.api-journeys-modern
  outputs = { target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mock/1234567890123456" }
}
override_module {
  target  = module.api-media
  outputs = { target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mock/1234567890123456" }
}
override_module {
  target = module.api-gateway-stage
}
override_module {
  target = module.api-analytics
}
override_module {
  target = module.api-languages
}
override_module {
  target = module.arclight
}
override_module {
  target = module.bastion
}
override_module {
  target = module.cloudflared
}
override_module {
  target = module.datadog_aurora
}
override_module {
  target = module.redis
}
override_module {
  target = module.clickhouse
}
override_module {
  target = module.plausible
}
override_module {
  target = module.users-migrate
}

override_resource {
  target = module.api-users.module.ecs-task.aws_alb_target_group.alb_target_group
  values = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users-private/1234567890123456" }
}

override_resource {
  target = module.mcp_next_steps.aws_lb_target_group.users_issuer
  values = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users-issuer/1234567890123456" }
}

override_resource {
  target = module.mcp_next_steps.aws_lb_target_group.mcp_public
  values = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mcp-public/1234567890123456" }
}

override_resource {
  target = module.mcp_next_steps.aws_lb_target_group.mcp_private
  values = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mcp-private/1234567890123456" }
}

run "disabled_stage_configuration_reads" {
  command = plan
  module {
    source = "./environments/stage"
  }
  variables {
    datadog_forwarder_lambda_arn = "arn:aws:lambda:us-east-2:123456789012:function:mock"
    versions                     = { aurora = "16.8" }
  }
  assert {
    condition = (
      length(data.aws_ssm_parameter.doppler_mcp_stage_token) == 0 &&
      length(data.doppler_secrets.mcp) == 0 &&
      module.mcp_next_steps.users_issuer_target_group_arn == null &&
      module.mcp_next_steps.users_issuer_security_group_id == null &&
      module.mcp_next_steps.users_private_security_group_id == null
    )
    error_message = "Disabled stage must not select the new MCP token or read its Doppler configuration."
  }
}

run "enabled_stage_configuration" {
  command = plan
  module {
    source = "./environments/stage"
  }
  variables {
    datadog_forwarder_lambda_arn = "arn:aws:lambda:us-east-2:123456789012:function:mock"
    versions                     = { aurora = "16.8" }
    mcp_stage = {
      enabled      = true
      image_digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    }
  }
  override_data {
    target = data.doppler_secrets.mcp
    values = { map = { MCP_EXCHANGE_CLIENT_SECRET = "synthetic" } }
  }
  assert {
    condition = (
      length(data.aws_ssm_parameter.doppler_mcp_stage_token) == 1 &&
      length(data.doppler_secrets.mcp) == 1 &&
      local.mcp_participant_environment.users.USERS_AUTHORIZATION_ENABLED == "true" &&
      local.mcp_participant_environment.users.USERS_AUTHORIZATION_PUBLIC_PORT == "8080" &&
      local.mcp_participant_environment.users.USERS_AUTHORIZATION_GATEWAY_HOST == "api-users.stage.internal:4002" &&
      contains(local.mcp_participant_variables.users, "PG_DATABASE_URL_USERS_AUTH")
    )
    error_message = "Enabled stage must select its configuration and hand the dedicated public listener, private Gateway host and authority secret to Users."
  }
  assert {
    condition     = local.mcp_participant_environment.users.AUTH_GATEWAY_URL == local.mcp_gateway_origin
    error_message = "API Users must send the stage consent profile query to the Gateway root."
  }
  assert {
    condition = (
      module.api-users.target_group_arn == "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users-private/1234567890123456" &&
      module.mcp_next_steps.users_issuer_target_group_arn == "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users-issuer/1234567890123456"
    )
    error_message = "With the Users module assembled, its existing private target and the new issuer target must remain distinct."
  }
}
