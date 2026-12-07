module "ecs-task" {
  source                = "../../../infrastructure/modules/aws/ecs-task"
  capacity_provider     = var.env == "stage" ? "FARGATE_SPOT" : null
  ecs_config            = var.ecs_config
  service_config        = local.service_config
  env                   = var.env
  doppler_token         = var.doppler_token
  plain_environment     = var.plain_environment
  environment_variables = concat(local.environment_variables, var.additional_environment_variables)
  alb_listener_arn      = var.alb_listener_arn
  alb_dns_name          = var.alb_dns_name
  dd_source             = "@graphql-hive/gateway"
}
