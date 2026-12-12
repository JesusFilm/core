output "mcp_repository" {
  value = {
    name = module.mcp_next_steps.repository_name
    url  = module.mcp_next_steps.repository_url
  }
}
