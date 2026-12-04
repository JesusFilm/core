variable "datadog_forwarder_lambda_arn" {
  type = string
}

variable "mcp_stage" {
  description = "Review-only defaults. Enable only through the separately authorized #10583 rollout after approving DNS, configuration and image."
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

variable "versions" {
  type = object({
    aurora = string
  })
  description = "Version targets selected by the root upgrade phase."

  validation {
    condition     = can(regex("^[0-9]+\\.[0-9]+$", var.versions.aurora))
    error_message = "Use an Aurora major.minor version."
  }
}

variable "allow_aurora_major_upgrade" {
  type        = bool
  description = "Explicit approval for this environment's live Aurora major upgrade; never inferred from an upgrade phase."
  default     = false
}
