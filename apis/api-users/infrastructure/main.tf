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
  additional_target_group_arns   = var.additional_target_group_arns
  additional_security_group_ids  = var.additional_security_group_ids
  application_memory             = var.mcp_ingress == null ? null : 1536
  ingress_proxy = var.mcp_ingress == null ? null : {
    name         = "users-authorization-ingress"
    image        = var.mcp_ingress.image
    public_port  = 8080
    private_port = 8081
    command = "echo '${base64encode(templatefile("${path.module}/authorization.conf.tftpl", {
      public_host  = var.mcp_ingress.public_host
      private_host = var.mcp_ingress.private_host
    }))}' | base64 -d > /etc/nginx/conf.d/default.conf; exec nginx -g 'daemon off;'"
  }
}
