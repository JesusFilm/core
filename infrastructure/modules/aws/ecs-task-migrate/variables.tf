variable "name" {
  type        = string
  description = "Task name, e.g. users-migrate. Resources are named jfp-<name>-<env>."

  validation {
    condition     = can(regex("^[a-z0-9-]+$", var.name))
    error_message = "name must be lowercase letters, digits and hyphens."
  }
}

variable "env" {
  type = string

  validation {
    condition     = contains(["stage", "prod"], var.env)
    error_message = "env must be stage or prod."
  }
}

variable "task_execution_role_arn" {
  type        = string
  description = "Execution role that pulls the image, reads the SSM secrets and writes the CloudWatch log."
}

variable "secrets" {
  type        = map(string)
  description = "Container environment variable name => SSM parameter name (a path starting with /). The parameters must already exist."

  validation {
    condition     = alltrue([for parameter in values(var.secrets) : startswith(parameter, "/")])
    error_message = "Each SSM parameter name must be a path starting with /."
  }
}

variable "cpu" {
  type    = number
  default = 256
}

variable "memory" {
  type    = number
  default = 512
}

variable "log_retention_days" {
  type    = number
  default = 90
}
