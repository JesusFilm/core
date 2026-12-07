variable "ecs_config" {
  type = object({
    vpc_id    = string
    is_public = bool
    subnets   = list(string)
    zone_id   = string
    alb = object({
      arn      = string
      dns_name = string
    })
    alb_target_group = object({
      port              = number
      protocol          = string
      path_pattern      = list(string)
      health_check_path = string
      health_check_port = optional(number)
      priority          = number
    })
    security_group_id       = string
    task_execution_role_arn = string
    cluster = object({
      id   = string
      name = string
    })
  })
}

variable "env" {
  type    = string
  default = "prod"
}

variable "doppler_token" {
  type        = string
  description = "Doppler token for API Users"
  sensitive   = true
}

variable "alb" {
  type = object({
    arn      = string
    dns_name = string
  })
}

variable "optional_environment_variables" {
  description = "Optional Doppler names to pass to the task when configured."
  type        = set(string)
  default     = []
}

variable "additional_environment_variables" {
  description = "Opt-in names from this service's existing Doppler config, published to SSM. Defaults preserve existing environments."
  type        = list(string)
  default     = []
}

variable "additional_target_group_arns" {
  type    = list(string)
  default = []
}

variable "additional_security_group_ids" {
  type    = list(string)
  default = []
}

variable "mcp_ingress" {
  description = "Stage-only embedded authorization ingress, supplied after the operator qualifies its image and hostnames."
  type = object({
    image        = string
    public_host  = string
    private_host = string
  })
  default = null

  validation {
    condition     = var.mcp_ingress == null ? true : var.env == "stage" && can(regex("@sha256:[a-f0-9]{64}$", var.mcp_ingress.image))
    error_message = "Authorization ingress requires stage and a digest-pinned nginx image."
  }
}

variable "plain_environment" {
  description = "Non-secret environment supplied by the environment stack."
  type        = map(string)
  default     = {}
}
