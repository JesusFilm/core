locals {
  oauth_public_hosts = join("|", [
    for host in [var.ingress.hosts.public, var.ingress.hosts.issuer] : replace(host, ".", "\\.")
  ])
}

resource "aws_wafv2_web_acl" "mcp" {
  count = var.enabled ? 1 : 0
  name  = local.family
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  rule {
    name     = "oauth-rate-limit"
    priority = 0

    action {
      block {
        custom_response { response_code = 429 }
      }
    }

    statement {
      rate_based_statement {
        limit                 = 300
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300

        scope_down_statement {
          and_statement {
            statement {
              regex_match_statement {
                regex_string = "^(${local.oauth_public_hosts})(:443)?$"
                field_to_match {
                  single_header { name = "host" }
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
            statement {
              regex_match_statement {
                regex_string = "^/(reg|token|auth(/[A-Za-z0-9_-]+)?)$"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.family}-oauth-rate-limit"
      sampled_requests_enabled   = false
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.family
    sampled_requests_enabled   = false
  }

  tags = local.tags
}

resource "aws_wafv2_web_acl_association" "mcp" {
  count        = var.enabled ? 1 : 0
  resource_arn = var.ingress.public_alb_arn
  web_acl_arn  = aws_wafv2_web_acl.mcp[0].arn
}
