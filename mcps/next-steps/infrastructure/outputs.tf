output "repository_url" {
  value = aws_ecr_repository.mcp.repository_url
}

output "repository_name" {
  value = aws_ecr_repository.mcp.name
}

output "target_groups" {
  value = { for name, group in aws_lb_target_group.mcp : name => group.arn }
}

output "users_issuer_target_group_arn" {
  value = var.enabled ? aws_lb_listener_rule.users_issuer["metadata"].action[0].target_group_arn : null
}

output "users_issuer_security_group_id" {
  value = var.enabled ? aws_security_group.users_issuer[0].id : null
}

output "users_private_security_group_id" {
  value = var.enabled ? aws_security_group.users_private[0].id : null
}
