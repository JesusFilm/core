locals {
  name_env       = "${var.name}-${var.env}"
  family         = "jfp-${local.name_env}"
  container_name = "${local.family}-app"
  # The awslogs driver names each stream <prefix>/<container>/<task id>; the
  # workflow rebuilds that name from these outputs to print the task's log.
  log_stream_prefix = "core"
  tags = {
    Name        = local.family
    Environment = var.env
    Purpose     = "database-migration"
  }
}
