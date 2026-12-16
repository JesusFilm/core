variable "enabled" {
  description = "Operator opt-in after image, configuration and participant prerequisites are qualified."
  type        = bool
  default     = false
}

variable "image_digest" {
  description = "Qualified image digest in this module's ECR repository. No tag fallback."
  type        = string
  default     = null
  nullable    = true

  validation {
    condition     = var.image_digest == null || can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "Supply an exact sha256 image digest."
  }
}

variable "replicas" {
  description = "Fixed replica count during initial stage qualification; no autoscaling."
  type        = number
  default     = 2

  validation {
    condition     = var.replicas >= 2 && var.replicas <= 4 && floor(var.replicas) == var.replicas
    error_message = "Stage qualification requires two to four replicas."
  }
}

variable "name" {
  type    = string
  default = "mcp-next-steps"
}

variable "env" {
  type    = string
  default = "stage"

  validation {
    condition     = var.env == "stage"
    error_message = "This initial MCP composition is stage-only."
  }
}

variable "port" {
  type    = number
  default = 4010

  validation {
    condition     = var.port >= 1024 && var.port <= 65535 && floor(var.port) == var.port
    error_message = "Use an unprivileged TCP port."
  }
}

variable "ecs_config" {
  type = object({
    vpc_id          = string
    subnets         = list(string)
    cluster_id      = string
    public_alb_sg   = string
    internal_alb_sg = string
  })
}

variable "runtime_config" {
  description = "Stage Doppler values, narrowed to the task allowlist when published to SSM."
  type        = map(string)
  sensitive   = true
  default     = {}
}

variable "ingress" {
  type = object({
    hosts                  = object({ public = string, issuer = string, users = string, mcp = string, owner = string, media = string })
    zone_id                = string
    public_alb_dns         = string
    public_alb_arn         = string
    internal_alb_dns       = string
    internal_alb_arn       = string
    certificate_arn        = string
    public_listener_arn    = string
    users_target_group_arn = string
    owner_target_group_arn = string
    media_target_group_arn = string
  })
}

variable "plain_environment" {
  description = "Stage URLs and feature flags derived by the environment stack. Never put credentials here."
  type        = map(string)
  default     = {}

  validation {
    condition = alltrue([for name in keys(var.plain_environment) :
      !contains(["NODE_ENV", "MCP_PORT", "MCP_EXCHANGE_CLIENT_SECRET", "MCP_AUTHORING_INTERNAL_SECRET", "MCP_LAUNCH_DARKLY_SDK_KEY", "MCP_READ_PUBLIC_KEY", "GOOGLE_APPLICATION_JSON"], name)
    ])
    error_message = "Plain environment must not override the MCP port, built-in settings or task secrets."
  }
}

variable "users_public_port" {
  description = "API Users public OAuth port, shared with its task mapping and plain environment."
  type        = number
  default     = 8080

  validation {
    condition     = var.users_public_port >= 1024 && var.users_public_port <= 65535 && floor(var.users_public_port) == var.users_public_port && var.users_public_port != 4002
    error_message = "Use an unprivileged TCP port distinct from the private Users listener on 4002."
  }
}
