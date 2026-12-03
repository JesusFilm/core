variable "mcp_stage" {
  description = "Stage MCP operator gate; leave disabled for this review. See environments/stage/MCP.md."
  type = object({
    users_proxy_image        = optional(string)
    media_provider_variables = optional(set(string), [])
    enabled                  = optional(bool, false)
    image_digest             = optional(string)
    replicas                 = optional(number, 2)
  })
  default = {}

  validation {
    condition = alltrue([for name in var.mcp_stage.media_provider_variables : contains([
      "CLOUDFLARE_WORKERS_AI_TOKEN", "YOUTUBE_CAPTIONS_CLIENT_ID", "YOUTUBE_CAPTIONS_CLIENT_SECRET", "YOUTUBE_CAPTIONS_REFRESH_TOKEN"
    ], name)])
    error_message = "Only the documented optional Media provider settings may be added."
  }
}

output "mcp_stage_repository" {
  value = module.stage.mcp_repository
}
