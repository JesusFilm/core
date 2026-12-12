mock_provider "aws" {}

# Plan the stage composition itself with all existing services replaced by
# synthetic module outputs. The new MCP module and configuration reads remain
# real configuration under mocked providers, so a count regression is visible.
mock_provider "doppler" {}
mock_provider "clickhouse" {}

run "disabled_stage_configuration_reads" {
  command = plan
  module {
    source = "./environments/stage"
  }
  variables {
    datadog_forwarder_lambda_arn = "arn:aws:lambda:us-east-2:123456789012:function:mock"
    versions                     = { aurora = "16.8" }
  }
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
    target  = module.api-users
    outputs = { target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mock/1234567890123456" }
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
  assert {
    condition = (
      length(data.aws_ssm_parameter.doppler_mcp_stage_token) == 0 &&
      length(data.doppler_secrets.mcp) == 0
    )
    error_message = "Disabled stage must not select the new MCP token or read its Doppler configuration."
  }
}
