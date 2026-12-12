# Every run uses a mocked AWS provider and plan-only execution. No credentials,
# backend, Doppler reads, AWS requests or apply operations are involved.
mock_provider "aws" {
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mock/1234567890123456" }
  }
  mock_resource "aws_lb_listener" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/mock/1234567890123456/1234567890123456" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-2:123456789012:log-group:mock" }
  }
  mock_resource "aws_ssm_parameter" {
    defaults = { arn = "arn:aws:ssm:us-east-2:123456789012:parameter/mock" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:us-east-2:123456789012:task-definition/mock:1" }
  }
  mock_data "aws_region" {
    defaults = { id = "us-east-2" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = {
      arn            = "arn:aws:ecr:us-east-2:123456789012:repository/jfp-mcp-next-steps-stage"
      repository_url = "123456789012.dkr.ecr.us-east-2.amazonaws.com/jfp-mcp-next-steps-stage"
    }
  }
}

variables {
  ecs_config = {
    vpc_id          = "vpc-0123456789abcdef0"
    subnets         = ["subnet-0123456789abcdef0", "subnet-0123456789abcdef1"]
    cluster_id      = "arn:aws:ecs:us-east-2:123456789012:cluster/jfp-ecs-cluster-stage"
    public_alb_sg   = "sg-0123456789abcdef0"
    internal_alb_sg = "sg-0123456789abcdef1"
  }
  ingress = {
    hosts = {
      public = "mcp-nextsteps.stage.central.jesusfilm.org"
      issuer = "auth-nextsteps.stage.central.jesusfilm.org"
      users  = "users-mcp-private.stage.central.jesusfilm.org"
      mcp    = "mcp-private.stage.central.jesusfilm.org"
      owner  = "journeys-mcp-private.stage.central.jesusfilm.org"
      media  = "media-mcp-private.stage.central.jesusfilm.org"
    }
    zone_id                = "Z0000000000000"
    public_alb_dns         = "public-alb.example.test"
    internal_alb_dns       = "internal-alb.example.test"
    internal_alb_arn       = "arn:aws:elasticloadbalancing:us-east-2:123456789012:loadbalancer/app/internal/1234567890123456"
    certificate_arn        = "arn:aws:acm:us-east-2:123456789012:certificate/12345678-1234-1234-1234-123456789012"
    public_listener_arn    = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/public/1234567890123456/1234567890123456"
    users_target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/users/1234567890123456"
    owner_target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/owner/1234567890123456"
    media_target_group_arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/media/1234567890123456"
  }
  runtime_config = {
    MCP_EXCHANGE_CLIENT_SECRET    = "synthetic-exchange-secret"
    MCP_AUTHORING_INTERNAL_SECRET = "synthetic-authoring-secret"
    MCP_LAUNCH_DARKLY_SDK_KEY     = "synthetic-sdk-key"
    MCP_READ_PUBLIC_KEY           = "synthetic-public-key"
    GOOGLE_APPLICATION_JSON       = "synthetic-firebase-identity"
    AUTH_JWKS                     = "must-not-enter-mcp"
    PG_DATABASE_URL_USERS_AUTH    = "must-not-enter-mcp"
    CLOUDFLARE_IMAGES_TOKEN       = "must-not-enter-mcp"
  }
}

run "disabled_bootstrap" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  assert {
    condition     = aws_ecr_repository.mcp.name == "jfp-mcp-next-steps-stage" && aws_ecr_repository.mcp.image_tag_mutability == "IMMUTABLE"
    error_message = "The repository must be preparable before an image exists."
  }
  assert {
    condition     = length(aws_ecs_service.mcp) == 0 && length(aws_ecs_task_definition.mcp) == 0 && length(aws_ssm_parameter.runtime) == 0 && length(aws_lb_listener.mcp_private) == 0 && length(aws_lb_listener_rule.mcp_public) == 0 && length(aws_route53_record.mcp) == 0
    error_message = "Bootstrap must not start tasks, provision secrets or expose ingress."
  }
}

run "enabled_stage" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    enabled      = true
    image_digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    plain_environment = {
      MCP_HOST       = "0.0.0.0"
      MCP_PUBLIC_URL = "https://mcp-nextsteps.stage.central.jesusfilm.org/mcp"
      MCP_AUTH_MODE  = "granted-reads"
    }
  }
  assert {
    condition = (
      aws_lb_target_group.users_issuer[0].port == 8080 &&
      aws_lb_target_group.users_issuer[0].health_check[0].path == "/.well-known/apollo/server-health" &&
      aws_lb_target_group.users_issuer[0].health_check[0].port == "traffic-port" &&
      length(aws_security_group.users_issuer[0].ingress) == 1 &&
      length(aws_security_group.users_private[0].ingress) == 1 &&
      alltrue([for rule in aws_security_group.users_private[0].ingress :
        rule.from_port == 4002 && rule.to_port == 4002 && rule.protocol == "tcp" &&
        toset(rule.security_groups) == toset([var.ecs_config.internal_alb_sg]) &&
        try(length(rule.cidr_blocks), 0) == 0 && try(length(rule.ipv6_cidr_blocks), 0) == 0 && rule.self != true
      ]) &&
      alltrue([for rule in aws_security_group.users_issuer[0].ingress :
        rule.from_port == 8080 && rule.to_port == 8080 && rule.protocol == "tcp" &&
        toset(rule.security_groups) == toset([var.ecs_config.public_alb_sg]) &&
        try(length(rule.cidr_blocks), 0) == 0 && try(length(rule.ipv6_cidr_blocks), 0) == 0 && rule.self != true
      ])
    )
    error_message = "The issuer target and probe must use 8080, reachable only from the public ALB."
  }
  assert {
    condition = (
      aws_lb_listener_rule.mcp_private["users"].action[0].target_group_arn == var.ingress.users_target_group_arn &&
      anytrue(flatten([for condition in aws_lb_listener_rule.mcp_private["users"].condition :
        [for pattern in condition.path_pattern : can(regex(one(pattern.regex_values), "/health")) && can(regex(one(pattern.regex_values), "/.well-known/apollo/server-health"))]
      ]))
    )
    error_message = "Private Users routing must reuse its existing target and retain both legacy and readiness probe paths."
  }
  assert {
    condition = (
      toset(keys(aws_ssm_parameter.runtime)) == toset(["MCP_EXCHANGE_CLIENT_SECRET"]) &&
      { for setting in jsondecode(aws_ecs_task_definition.mcp[0].container_definitions)[0].environment : setting.name => setting.value } == merge({ NODE_ENV = "production" }, var.plain_environment)
    )
    error_message = "Reads-only MCP must inject endpoints as plain environment and publish only its exchange credential. Runtime limits use code defaults."
  }
  assert {
    condition     = length(aws_lb_target_group.mcp) == 2 && length(aws_lb_listener_rule.mcp_public) == 2 && length(aws_lb_listener_rule.users_issuer) == 8 && length(aws_lb_listener_rule.mcp_private) == 4
    error_message = "Stage must compose both ingress classes and all public issuer route families."
  }
  assert {
    condition     = aws_lb_listener.mcp_private[0].protocol == "HTTPS" && aws_lb_listener.mcp_private[0].default_action[0].fixed_response[0].status_code == "404" && aws_lb_listener_rule.mcp_public_deny[0].action[0].fixed_response[0].status_code == "404"
    error_message = "Private TLS and public fallback must fail closed."
  }
  assert {
    condition     = aws_ecs_service.mcp[0].desired_count == 2 && aws_ecs_service.mcp[0].network_configuration[0].assign_public_ip == false && aws_ecs_service.mcp[0].deployment_minimum_healthy_percent == 100 && aws_lb_target_group.mcp["public"].deregistration_delay == "30"
    error_message = "Qualification requires private tasks, two replicas and bounded rolling drain."
  }
  assert {
    condition     = alltrue([for name in keys(aws_ssm_parameter.runtime) : startswith(name, "MCP_")]) && !contains(keys(aws_ssm_parameter.runtime), "AUTH_JWKS") && !contains(keys(aws_ssm_parameter.runtime), "PG_DATABASE_URL_USERS_AUTH") && !contains(keys(aws_ssm_parameter.runtime), "CLOUDFLARE_IMAGES_TOKEN")
    error_message = "Issuer signing material, databases and media credentials must stay out of MCP."
  }
  assert {
    condition     = length(aws_iam_role_policy.execution) == 1 && length(aws_iam_role.task) == 1
    error_message = "MCP needs separate execution and permissionless task roles."
  }
  assert {
    condition = alltrue([for request in concat([
      ["/.well-known/openid-configuration", "GET"],
      ["/.well-known/oauth-authorization-server", "GET"],
      ["/jwks", "GET"],
      ["/auth", "GET"],
      ["/auth/abc-123", "POST"],
      ["/reg", "POST"],
      ["/token", "POST"],
      ["/interaction/abc-123", "GET"],
      ["/connections", "POST"]
      ], [for operation in ["details", "review", "decision"] : ["/interaction/abc-123/${operation}", "POST"]],
      [for operation in ["review", "approve", "access-options", "access-review", "access-approve", "disconnect", "members"] : ["/connections/abc-123/${operation}", "OPTIONS"]]) :
      anytrue([for rule in aws_lb_listener_rule.users_issuer :
        anytrue(flatten([for condition in rule.condition : [for pattern in condition.path_pattern : can(regex(one(pattern.regex_values), request[0]))]])) &&
        anytrue(flatten([for condition in rule.condition : [for method in condition.http_request_method : contains(method.values, request[1])]]))
      ])
    ])
    error_message = "Every public issuer route family must permit its contracted method."
  }
  assert {
    condition = alltrue([for request in [["/token", "GET"], ["/jwks", "POST"], ["/auth", "DELETE"], ["/interaction/abc-123", "POST"], ["/connections/abc-123/approve", "GET"]] :
      !anytrue([for rule in aws_lb_listener_rule.users_issuer :
        anytrue(flatten([for condition in rule.condition : [for pattern in condition.path_pattern : can(regex(one(pattern.regex_values), request[0]))]])) &&
        anytrue(flatten([for condition in rule.condition : [for method in condition.http_request_method : contains(method.values, request[1])]]))
      ])
    ])
    error_message = "A matching public path must not bypass its HTTP method restriction."
  }
  assert {
    condition = alltrue(flatten([for path in ["/graphql", "/health", "/.well-known/apollo/server-health", "/token/introspection", "/internal/reads/exchange", "/internal/permissions/begin", "/internal/operations", "/connections/id/unrecognized", "/auth/id/extra"] :
      [for rule in aws_lb_listener_rule.users_issuer : [for condition in rule.condition : [for pattern in condition.path_pattern : !can(regex(one(pattern.regex_values), path))]]]
    ]))
    error_message = "No private or unknown Users path may match a public issuer rule."
  }
}

run "stage_authoring_identity" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    enabled           = true
    image_digest      = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    plain_environment = { MCP_AUTHORING_ENABLED = "true" }
  }
  assert {
    condition = (
      contains(keys(aws_ssm_parameter.runtime), "GOOGLE_APPLICATION_JSON") &&
      aws_ssm_parameter.runtime["GOOGLE_APPLICATION_JSON"].type == "SecureString" &&
      contains([for secret in jsondecode(aws_ecs_task_definition.mcp[0].container_definitions)[0].secrets : secret.name], "GOOGLE_APPLICATION_JSON")
    )
    error_message = "Feature-gated authoring must receive its Firebase identity through the ECS secret reference."
  }
}

run "missing_image" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    enabled = true
  }
  expect_failures = [aws_ecs_task_definition.mcp]
}

run "reject_production" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    env = "prod"
  }
  expect_failures = [var.env]
}

run "reject_single_replica" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    replicas = 1
  }
  expect_failures = [var.replicas]
}

run "missing_required_secret" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    enabled        = true
    image_digest   = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    runtime_config = {}
  }
  expect_failures = [aws_ssm_parameter.runtime]
}

run "reject_plaintext_credentials" {
  command = plan
  module {
    source = "../mcps/next-steps/infrastructure"
  }
  variables {
    plain_environment = { MCP_EXCHANGE_CLIENT_SECRET = "must-use-ssm" }
  }
  expect_failures = [var.plain_environment]
}

