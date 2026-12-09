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
  description = "Doppler token for API Media"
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

variable "plain_environment" {
  description = "Non-secret environment supplied by the environment stack."
  type        = map(string)
  default     = {}
}
