locals {
  # Match the public route table in the feature-branch Users image. Split connection
  # operations to keep each ALB regular expression within its length limit.
  issuer_routes = {
    metadata          = { priority = 210, path = "^/(\\.well-known/(openid-configuration|oauth-authorization-server)|jwks)$", methods = ["GET"] }
    auth              = { priority = 211, path = "^/auth(/[A-Za-z0-9_-]+)?$", methods = ["GET", "POST"] }
    token             = { priority = 212, path = "^/(reg|token)$", methods = ["POST"] }
    interaction       = { priority = 213, path = "^/interaction/[A-Za-z0-9_-]+$", methods = ["GET"] }
    decision          = { priority = 214, path = "^/interaction/[A-Za-z0-9_-]+/(details|review|decision)$", methods = ["POST", "OPTIONS"] }
    connections       = { priority = 215, path = "^/connections$", methods = ["POST", "OPTIONS"] }
    connection_review = { priority = 216, path = "^/connections/[A-Za-z0-9-]{1,128}/(review|approve|disconnect|members)$", methods = ["POST", "OPTIONS"] }
    connection_access = { priority = 217, path = "^/connections/[A-Za-z0-9-]{1,128}/(access-options|access-review|access-approve)$", methods = ["POST", "OPTIONS"] }
    connection_events = { priority = 218, path = "^/connections/(active-edit|completion|banner-start|banner-completion)$", methods = ["POST", "OPTIONS"] }
    connection_name   = { priority = 219, path = "^/connections/[A-Za-z0-9-]{1,128}/name$", methods = ["POST", "OPTIONS"] }
    completion        = { priority = 220, path = "^/connection-completion$", methods = ["POST"] }
  }
}

# The existing stage wildcard certificate covers every proposed name. Private
# records resolve to the internal ALB and cannot make it internet reachable.
resource "aws_route53_record" "mcp" {
  for_each = var.enabled ? var.ingress.hosts : {}
  zone_id  = var.ingress.zone_id
  name     = each.value
  type     = "CNAME"
  ttl      = 300
  records  = [contains(["public", "issuer"], each.key) ? var.ingress.public_alb_dns : var.ingress.internal_alb_dns]
}

resource "aws_lb_listener" "mcp_private" {
  count             = var.enabled ? 1 : 0
  load_balancer_arn = var.ingress.internal_alb_arn
  port              = 443
  protocol          = "HTTPS"
  certificate_arn   = var.ingress.certificate_arn
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
  tags = local.tags
}

resource "aws_lb_listener_rule" "mcp_public" {
  for_each     = var.enabled ? { protocol = { path = "/mcp", methods = ["POST"], priority = 200 }, discovery = { path = "/.well-known/oauth-protected-resource/mcp", methods = ["GET"], priority = 201 } } : {}
  listener_arn = var.ingress.public_listener_arn
  priority     = each.value.priority
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.mcp_public[0].arn
  }
  condition {
    host_header { values = [var.ingress.hosts.public] }
  }
  condition {
    path_pattern { values = [each.value.path] }
  }
  condition {
    http_request_method { values = each.value.methods }
  }
  tags       = local.tags
  depends_on = [aws_wafv2_web_acl_association.mcp]
}

resource "aws_lb_target_group" "users_issuer" {
  count                = var.enabled ? 1 : 0
  name                 = "users-mcp-stage-public"
  port                 = var.users_public_port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.ecs_config.vpc_id
  deregistration_delay = 30
  health_check {
    path    = "/.well-known/apollo/server-health"
    port    = "traffic-port"
    matcher = "200"
  }
  tags = local.tags
}

resource "aws_lb_listener_rule" "users_issuer" {
  for_each     = var.enabled ? local.issuer_routes : {}
  listener_arn = var.ingress.public_listener_arn
  priority     = each.value.priority
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.users_issuer[0].arn
  }
  condition {
    host_header { values = [var.ingress.hosts.issuer] }
  }
  condition {
    path_pattern { regex_values = [each.value.path] }
  }
  condition {
    http_request_method { values = each.value.methods }
  }
  tags       = local.tags
  depends_on = [aws_wafv2_web_acl_association.mcp]
}

resource "aws_lb_listener_rule" "mcp_public_deny" {
  count        = var.enabled ? 1 : 0
  listener_arn = var.ingress.public_listener_arn
  priority     = 229
  action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
  condition {
    host_header { values = [var.ingress.hosts.public, var.ingress.hosts.issuer] }
  }
  tags = local.tags
}

resource "aws_lb_listener_rule" "mcp_private" {
  for_each = var.enabled ? {
    users = { host = var.ingress.hosts.users, target = var.ingress.users_target_group_arn, path = "^/(graphql|health|\\.well-known/apollo/server-health|token/introspection|internal/.*)$" }
    mcp   = { host = var.ingress.hosts.mcp, target = aws_lb_target_group.mcp_private[0].arn, path = "^/(internal/authoring/decision|health|ready)$" }
    owner = { host = var.ingress.hosts.owner, target = var.ingress.owner_target_group_arn, path = "^/(mcp/.*|health|\\.well-known/apollo/server-health)$" }
    media = { host = var.ingress.hosts.media, target = var.ingress.media_target_group_arn, path = "^/(mcp/.*|health|\\.well-known/apollo/server-health)$" }
  } : {}
  listener_arn = aws_lb_listener.mcp_private[0].arn
  action {
    type             = "forward"
    target_group_arn = each.value.target
  }
  condition {
    host_header { values = [each.value.host] }
  }
  condition {
    path_pattern { regex_values = [each.value.path] }
  }
  tags = local.tags
}

resource "aws_security_group" "users_issuer" {
  count  = var.enabled ? 1 : 0
  name   = "users-mcp-stage-public-alb"
  vpc_id = var.ecs_config.vpc_id
  ingress {
    from_port       = var.users_public_port
    to_port         = var.users_public_port
    protocol        = "tcp"
    security_groups = [var.ecs_config.public_alb_sg]
  }
  tags = local.tags
  timeouts { delete = "30m" }
}

# Security groups are additive. Replace Users' shared all-ports internal group
# while MCP is enabled so that it cannot also grant internal ALB access to 8080.
resource "aws_security_group" "users_private" {
  count  = var.enabled ? 1 : 0
  name   = "users-mcp-stage-private-alb"
  vpc_id = var.ecs_config.vpc_id
  ingress {
    from_port       = 4002
    to_port         = 4002
    protocol        = "tcp"
    security_groups = [var.ecs_config.internal_alb_sg]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
  timeouts { delete = "30m" }
}
