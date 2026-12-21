locals {
  port = 4005
  # Every key here must exist in the api-media Doppler config of each
  # environment (it becomes an SSM parameter, and AWS rejects an empty value).
  # Short-link settings that have no value yet are left out, and api-media
  # treats each as switched off. Add them back as the values arrive (the
  # module makes an SSM parameter per name, so the Doppler key must exist and
  # be non-empty in every environment):
  #   SLACK_SHORT_LINKS_BOT_TOKEN, SLACK_SHORT_LINKS_CHANNEL_ID
  #     -> destination health alerts (logged only until then)
  #   CLOUDFLARE_R2_BACKUPS_BUCKET (plus optional CLOUDFLARE_R2_BACKUPS_ENDPOINT,
  #   CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID, CLOUDFLARE_R2_BACKUPS_SECRET)
  #     -> wired via optional_environment_variables in main.tf so the private
  #        backup bucket activates automatically once populated in Doppler
  optional_environment_variables = [
    "CLOUDFLARE_R2_BACKUPS_BUCKET",
    "CLOUDFLARE_R2_BACKUPS_ENDPOINT",
    "CLOUDFLARE_R2_BACKUPS_ACCESS_KEY_ID",
    "CLOUDFLARE_R2_BACKUPS_SECRET"
  ]

  environment_variables = [
    "ARCLIGHT_API_KEY",
    "ARCLIGHT_V3_URL",
    "ALGOLIA_APPLICATION_ID",
    "ALGOLIA_API_KEY",
    "ALGOLIA_INDEX_VIDEO_VARIANTS",
    "ALGOLIA_INDEX_VIDEOS",
    "ALGOLIA_INDEX_LANGUAGES",
    "CLOUDFLARE_IMAGES_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_IMAGE_ACCOUNT",
    "CLOUDFLARE_R2_ACCESS_KEY_ID",
    "CLOUDFLARE_R2_BUCKET",
    "CLOUDFLARE_R2_CUSTOM_DOMAIN",
    "CLOUDFLARE_R2_ENDPOINT",
    "CLOUDFLARE_R2_SECRET",
    "CORS_ORIGIN",
    "CROWDIN_API_KEY",
    "CROWDIN_PROJECT_ID",
    "CROWDIN_DISTRIBUTION_HASH",
    "FIREBASE_API_KEY",
    "GATEWAY_HMAC_SECRET",
    "GATEWAY_URL",
    "GOOGLE_APPLICATION_JSON",
    "INTEROP_TOKEN",
    "JOURNEYS_SHORTLINK_DOMAIN",
    "MUX_ACCESS_TOKEN_ID",
    "MUX_SECRET_KEY",
    "MUX_UGC_ACCESS_TOKEN_ID",
    "MUX_UGC_SECRET_KEY",
    "NAT_ADDRESSES",
    "PG_DATABASE_URL_MEDIA",
    "PG_DATABASE_URL_LANGUAGES",
    "PG_DATABASE_URL_JOURNEYS",
    "PG_DATABASE_URL_USERS",
    "REDIS_PORT",
    "REDIS_URL",
    "SLACK_DATA_LANGS_CHANNEL_ID",
    "SLACK_PRODUCTION_MANAGERS_CHANNEL_ID",
    "SLACK_VIDEO_ADMIN_BOT_TOKEN",
    "VERCEL_SHORT_LINKS_PROJECT_ID",
    "VERCEL_TEAM_ID",
    "VERCEL_TOKEN",
    "SEGMIND_API_KEY",
    "UNSPLASH_ACCESS_KEY",
    "WATCH_REVALIDATE_SECRET",
    "WATCH_URL",
    "SHORT_LINKS_CLICKHOUSE_DATABASE",
    "SHORT_LINKS_CLICKHOUSE_PASSWORD",
    "SHORT_LINKS_CLICKHOUSE_URL",
    "SHORT_LINKS_CLICKHOUSE_USER",
    "CLOUDFLARE_SHORT_LINKS_API_TOKEN",
    "CLOUDFLARE_SHORT_LINKS_KV_NAMESPACE_ID"
  ]
  service_config = {
    name                              = "api-media"
    is_public                         = false
    container_port                    = local.port
    host_port                         = local.port
    cpu                               = 1024
    memory                            = 2048
    desired_count                     = var.env == "stage" ? 1 : 1
    zone_id                           = var.ecs_config.zone_id
    health_check_grace_period_seconds = 60
    alb_target_group = merge(var.ecs_config.alb_target_group, {
      port = local.port
      # Stage fails fast, like api-gateway: these were set by hand on the
      # stage target groups while ecs-task ignored health_check drift.
      # null = the module defaults, which is what prod has.
      health_check_interval            = var.env == "stage" ? 5 : null
      health_check_timeout             = var.env == "stage" ? 3 : null
      health_check_healthy_threshold   = var.env == "stage" ? 2 : null
      health_check_unhealthy_threshold = var.env == "stage" ? 2 : null
    })
    auto_scaling = {
      max_capacity = var.env == "stage" ? 1 : 3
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
