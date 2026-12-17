module "alb-listener" {
  source   = "../../../infrastructure/modules/aws/alb-listener"
  alb_arn  = var.alb.arn
  port     = local.port
  protocol = "HTTP"
}

module "ecs-task" {
  source                         = "../../../infrastructure/modules/aws/ecs-task"
  capacity_provider              = var.env == "stage" ? "FARGATE_SPOT" : null
  ecs_config                     = var.ecs_config
  service_config                 = local.service_config
  env                            = var.env
  doppler_token                  = var.doppler_token
  plain_environment              = var.plain_environment
  environment_variables          = concat(local.environment_variables, var.additional_environment_variables)
  optional_environment_variables = var.optional_environment_variables
  alb_listener_arn               = module.alb-listener.arn
  alb_dns_name                   = var.alb.dns_name
  dd_source                      = "graphql-yoga"
  additional_target_groups       = var.additional_target_groups
  additional_security_group_ids  = var.additional_security_group_ids
  additional_container_ports     = var.authorization_public_port == null ? [] : [var.authorization_public_port]
}
