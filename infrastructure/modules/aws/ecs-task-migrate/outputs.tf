output "task_definition_family" {
  value = aws_ecs_task_definition.migrate.family
}

output "container_name" {
  value = local.container_name
}

output "ecr_repository_name" {
  value = aws_ecr_repository.migrate.name
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.migrate.name
}

output "log_stream_prefix" {
  value = local.log_stream_prefix
}
