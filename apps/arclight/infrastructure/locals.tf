locals {
  port = 3000
  environment_variables = [
    "NEXT_PUBLIC_GATEWAY_URL",
    "NEXT_PUBLIC_ALGOLIA_APP_ID",
    "NEXT_PUBLIC_ALGOLIA_INDEX_COUNTRIES",
    "NEXT_PUBLIC_ALGOLIA_INDEX_LANGUAGES",
    "NEXT_PUBLIC_ALGOLIA_INDEX_VIDEOS",
    "NEXT_PUBLIC_ALGOLIA_SEARCH_API_KEY",
    "NEXT_PUBLIC_MUX_DEFAULT_REPORTING_KEY",
    "REDIS_URL",
    "REDIS_PORT",
    "BC_ACCOUNT_ID",
    "BC_POLICY_KEY",
    "PG_DATABASE_URL_MEDIA",
    "PG_DATABASE_URL_LANGUAGES",
    "CLOUDFLARE_IMAGE_ACCOUNT",
    "AGENTS_ANON_LIMIT",
    "AGENTS_TRUSTED_PROXY_HOPS"
  ]
  # Stage peaked at 0.6 GiB of memory and a few percent of one vCPU over
  # 14 days, so it runs on half the task size prod gets.
  service_config = {
    name           = "arclight"
    is_public      = true
    container_port = local.port
    host_port      = local.port
    cpu            = var.env == "stage" ? 512 : 1024
    memory         = var.env == "stage" ? 1024 : 2048
    desired_count  = var.env == "stage" ? 1 : 2
    zone_id        = var.ecs_config.zone_id
    alb = {
      arn      = var.ecs_config.alb.arn
      dns_name = var.ecs_config.alb.dns_name
    }
    alb_target_group = merge(var.ecs_config.alb_target_group, {
      port = local.port
    })
    auto_scaling = {
      max_capacity = var.env == "stage" ? 1 : 4
      min_capacity = var.env == "stage" ? 1 : 1
      cpu = {
        target_value = 75
      }
      memory = {
        target_value = 75
      }
    }
  }
}
