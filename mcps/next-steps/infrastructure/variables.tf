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
    internal_alb_dns       = string
    internal_alb_arn       = string
    certificate_arn        = string
    public_listener_arn    = string
    users_target_group_arn = string
    owner_target_group_arn = string
    media_target_group_arn = string
  })
}
