# All reads and resources are mocked. Only plan the task and its parameter set.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_region" {
    defaults = { id = "us-east-2" }
  }
  mock_data "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/ecs-task" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = { repository_url = "123456789012.dkr.ecr.us-east-2.amazonaws.com/mock" }
  }
  mock_resource "aws_ssm_parameter" {
    defaults = { arn = "arn:aws:ssm:us-east-2:123456789012:parameter/mock" }
  }
  mock_resource "aws_alb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/mock/0123456789abcdef" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:us-east-2:123456789012:task-definition/mock:1" }
  }
}

mock_provider "doppler" {
  mock_data "doppler_secrets" {
    defaults = {
      map = {
        APP_CONFIG            = "synthetic-required"
        AUTH_CIMD_ORIGINS     = "   "
        MCP_MEDIA_INGRESS_URL = "https://media.example.test"
      }
    }
  }
}

variables {
  env           = "stage"
  doppler_token = "synthetic"
  ecs_config = {
    vpc_id                  = "vpc-0123456789abcdef0"
    is_public               = false
    subnets                 = ["subnet-0123456789abcdef0"]
    security_group_id       = "sg-0123456789abcdef0"
    task_execution_role_arn = "arn:aws:iam::123456789012:role/ecs-execution"
    cluster = {
      id   = "arn:aws:ecs:us-east-2:123456789012:cluster/mock"
      name = "mock"
    }
  }
  service_config = {
    name           = "api-example"
    container_port = 4002
    host_port      = 4002
    cpu            = 512
    memory         = 1024
    desired_count  = 1
    zone_id        = "Z0000000000000"
    is_public      = false
    alb_target_group = {
      port              = 4002
      protocol          = "HTTP"
      path_pattern      = ["/graphql"]
      health_check_path = "/health"
      priority          = 20
    }
    auto_scaling = {
      max_capacity = 1
      min_capacity = 1
      cpu          = { target_value = 75 }
      memory       = { target_value = 75 }
    }
  }
  alb_listener_arn               = "arn:aws:elasticloadbalancing:us-east-2:123456789012:listener/app/mock/0123456789abcdef/0123456789abcdef"
  alb_dns_name                   = "internal.example.test"
  environment_variables          = ["APP_CONFIG"]
  optional_environment_variables = ["AUTH_CIMD_ORIGINS", "MCP_MEDIA_INGRESS_URL", "UNSET_SETTING", "APP_CONFIG"]
}

run "omit_missing_or_blank_optional_values" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }

  assert {
    condition     = toset(keys(aws_ssm_parameter.parameters)) == toset(["APP_CONFIG", "MCP_MEDIA_INGRESS_URL"])
    error_message = "Only required keys and populated optional keys may be published to SSM."
  }
  assert {
    condition = toset([
      for secret in jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)[0].secrets : secret.name
    ]) == toset(["APP_CONFIG", "MCP_MEDIA_INGRESS_URL", "DD_API_KEY"])
    error_message = "The app container must receive no secret reference for a missing or blank optional key."
  }
}

run "plain_environment_does_not_publish_ssm_parameters" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  variables {
    plain_environment = {
      AUTH_ENVIRONMENT             = "stage"
      MCP_IMAGE_GENERATION_ENABLED = "false"
    }
  }
  assert {
    condition = (
      !contains(keys(aws_ssm_parameter.parameters), "AUTH_ENVIRONMENT") &&
      !contains(keys(aws_ssm_parameter.parameters), "MCP_IMAGE_GENERATION_ENABLED") &&
      alltrue([for name, value in var.plain_environment : contains(
        jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)[0].environment,
        { name = name, value = value }
      )])
    )
    error_message = "Non-secret flags and configuration must be supplied directly without SSM parameters."
  }
}

run "reject_missing_users_authority_database" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  variables {
    environment_variables          = ["PG_DATABASE_URL_USERS_AUTH"]
    optional_environment_variables = []
  }
  expect_failures = [aws_ssm_parameter.parameters]
}

run "reject_blank_users_authority_database" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  override_data {
    target = data.doppler_secrets.app
    values = { map = { PG_DATABASE_URL_USERS_AUTH = "   " } }
  }
  variables {
    environment_variables          = ["PG_DATABASE_URL_USERS_AUTH"]
    optional_environment_variables = []
  }
  expect_failures = [aws_ssm_parameter.parameters]
}

run "reject_plain_environment_secret_collision" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  variables {
    plain_environment = { APP_CONFIG = "must-use-ssm" }
  }
  expect_failures = [var.plain_environment]
}

run "users_dual_listener_without_proxy" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  variables {
    additional_container_ports = [8080]
    additional_target_groups = [{
      arn  = "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/issuer/0123456789abcdef"
      port = 8080
    }]
    additional_security_group_ids = ["sg-0123456789abcdef1"]
    plain_environment = {
      USERS_AUTHORIZATION_PUBLIC_PORT  = "8080"
      USERS_AUTHORIZATION_GATEWAY_HOST = "api-users.stage.internal:4002"
    }
  }
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)[0].portMappings == [
        { containerPort = 4002, hostPort = 4002, protocol = "tcp" },
        { containerPort = 8080, hostPort = 8080, protocol = "tcp" }
      ] &&
      length(jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)) == 3 &&
      aws_ecs_task_definition.ecs_task_definition.memory == "1024" &&
      jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)[0].memory == 1024
    )
    error_message = "Both listeners must be on the application, with only the existing log sidecars and unchanged memory budget."
  }
  assert {
    condition = (
      length(aws_ecs_service.ecs_service.load_balancer) == 2 &&
      alltrue([for target in aws_ecs_service.ecs_service.load_balancer :
        target.container_name == "jfp-api-example-stage-app" &&
        target.container_port == (target.target_group_arn == var.additional_target_groups[0].arn ? 8080 : 4002)
      ]) &&
      aws_alb_target_group.alb_target_group.port == 4002 &&
      aws_alb_target_group.alb_target_group.health_check[0].path == "/health" &&
      toset(aws_ecs_service.ecs_service.network_configuration[0].security_groups) == toset([
        var.ecs_config.security_group_id, "sg-0123456789abcdef1"
      ])
    )
    error_message = "Public ingress must attach to app port 8080 while retaining the private target on 4002 and existing private security group."
  }
}

run "default_listener_unchanged" {
  command = plan
  module {
    source = "./modules/aws/ecs-task"
  }
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)[0].portMappings == [
        { containerPort = 4002, hostPort = 4002, protocol = "tcp" }
      ] &&
      length(jsondecode(aws_ecs_task_definition.ecs_task_definition.container_definitions)) == 3 &&
      length(aws_ecs_service.ecs_service.load_balancer) == 1 &&
      aws_alb_target_group.alb_target_group.port == 4002 &&
      aws_alb_target_group.alb_target_group.health_check[0].path == "/health"
    )
    error_message = "Existing services must keep one app port, one private target and legacy health routing by default."
  }
}
