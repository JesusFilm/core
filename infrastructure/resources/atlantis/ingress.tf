# Paths the load balancer forwards to Atlantis: webhooks, the health endpoint and
# the operator pages. Anything not listed gets a fixed 404. A new Atlantis version
# that adds a page needs its path added here.
locals {
  atlantis_paths = {
    webhooks = { priority = 100, values = ["/events", "/healthz"] }
    locks    = { priority = 110, values = ["/", "/lock", "/locks"] }
    applies  = { priority = 120, values = ["/apply/lock", "/apply/unlock"] }
    # "?*" requires a job ID. "*" also matches slashes, so this covers /jobs/<id>/ws.
    jobs = { priority = 130, values = ["/jobs/?*", "/static/*"] }
  }
}

# The module has no target group output, so take it from the listener it creates.
data "aws_lb_listener" "https" {
  arn = module.atlantis.alb_https_listeners_arn[0]
}

resource "aws_lb_listener_rule" "forwarded_paths" {
  for_each = local.atlantis_paths

  listener_arn = module.atlantis.alb_https_listeners_arn[0]
  priority     = each.value.priority

  action {
    type             = "forward"
    target_group_arn = data.aws_lb_listener.https.default_action[0].target_group_arn
  }

  condition {
    path_pattern {
      values = each.value.values
    }
  }

  tags = {
    Name = "atlantis-${each.key}"
  }
}

resource "aws_lb_listener_rule" "other_paths" {
  listener_arn = module.atlantis.alb_https_listeners_arn[0]
  priority     = 1000

  action {
    type = "fixed-response"

    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }

  condition {
    path_pattern {
      values = ["*"]
    }
  }

  tags = {
    Name = "atlantis-other-paths"
  }

  # Webhooks must stay routable while the rules are created or removed.
  depends_on = [aws_lb_listener_rule.forwarded_paths]
}
