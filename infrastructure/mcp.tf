variable "mcp_stage" {
  description = "Committed stage MCP settings. Enable and roll back through reviewed PRs as described in environments/stage/MCP.md."
  type = object({
    features = optional(object({
      authoring        = optional(bool, false)
      edits            = optional(bool, false)
      media            = optional(bool, false)
      image_uploads    = optional(bool, false)
      video_uploads    = optional(bool, false)
      image_generation = optional(bool, false)
    }), {})
    auth_clients = optional(list(object({
      client_id     = string
      client_name   = string
      redirect_uris = list(string)
    })), [])
    introspection_client_id  = optional(string, "mcp-nextsteps-stage")
    media_provider_variables = optional(set(string), [])
    enabled                  = optional(bool, false)
    image_digest             = optional(string)
    replicas                 = optional(number, 2)
  })
  default = {
    enabled      = true
    image_digest = "sha256:0860fb60639a07be96d324dda2270345435654bf1efd8ba748c92c402f986aab"
    features = {
      authoring        = true
      edits            = true
      media            = true
      image_uploads    = true
      video_uploads    = true
      image_generation = true
    }
  }
}

output "mcp_stage_repository" {
  value = module.stage.mcp_repository
}
