locals {
  family = "jfp-${var.name}-${var.env}"
  tags = {
    Service     = var.name
    Environment = var.env
    ManagedBy   = "OpenTofu"
  }
  # Keep database credentials, issuer private keys, cookie keys, Media provider
  # credentials and AWS access keys outside the MCP task.
  authoring_enabled = var.enabled && lookup(var.plain_environment, "MCP_AUTHORING_ENABLED", "false") == "true"
  environment_variables = toset(concat([
    "MCP_EXCHANGE_CLIENT_SECRET"
    ], local.authoring_enabled ? [
    "MCP_AUTHORING_INTERNAL_SECRET", "MCP_LAUNCH_DARKLY_SDK_KEY", "MCP_READ_PUBLIC_KEY", "GOOGLE_APPLICATION_JSON"
  ] : []))
  assume_task_role = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:ecs:${data.aws_region.current.id}:${data.aws_caller_identity.current.account_id}:*" }
      }
    }]
  })
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

# The repository is independent of runtime enablement and the first image.
resource "aws_ecr_repository" "mcp" {
  name                 = local.family
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  tags = local.tags
}

resource "aws_ecr_lifecycle_policy" "mcp" {
  repository = aws_ecr_repository.mcp.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Retain the latest 30 images for digest-pinned rollback"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 30
      }
      action = { type = "expire" }
    }]
  })
}

resource "aws_ssm_parameter" "runtime" {
  for_each = var.enabled ? local.environment_variables : toset([])
  name     = "/ecs/mcp-nextsteps/${var.env}/${each.key}"
  type     = "SecureString"
  value    = lookup(var.runtime_config, each.key, "")
  lifecycle {
    precondition {
      condition     = try(nonsensitive(trimspace(var.runtime_config[each.key]) != ""), false)
      error_message = "Populate the required MCP Doppler setting ${each.key} before enabling stage runtime."
    }
  }
  tags = local.tags
}

moved {
  from = aws_cloudwatch_log_group.mcp[0]
  to   = aws_cloudwatch_log_group.mcp
}

# Keep logs available when the runtime is disabled for rollback.
resource "aws_cloudwatch_log_group" "mcp" {
  name              = "/ecs/${local.family}"
  retention_in_days = 14
  tags              = local.tags
}

resource "aws_iam_role" "execution" {
  count              = var.enabled ? 1 : 0
  name               = "${local.family}-execution"
  assume_role_policy = local.assume_task_role
  tags               = local.tags
}

resource "aws_iam_role_policy" "execution" {
  count = var.enabled ? 1 : 0
  name  = "image-config-logs"
  role  = aws_iam_role.execution[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = aws_ecr_repository.mcp.arn
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameters"]
        Resource = [for parameter in aws_ssm_parameter.runtime : parameter.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.mcp.arn}:*"
      }
    ]
  })
}

# The MCP application has no AWS API permissions. ECS injects SSM values using
# the separate execution role; the Doppler service token never enters the task.
resource "aws_iam_role" "task" {
  count              = var.enabled ? 1 : 0
  name               = "${local.family}-task"
  assume_role_policy = local.assume_task_role
  tags               = local.tags
}

resource "aws_security_group" "mcp" {
  count  = var.enabled ? 1 : 0
  name   = "${local.family}-task"
  vpc_id = var.ecs_config.vpc_id
  ingress {
    from_port       = var.port
    to_port         = var.port
    protocol        = "tcp"
    security_groups = [var.ecs_config.public_alb_sg, var.ecs_config.internal_alb_sg]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
}

moved {
  from = aws_lb_target_group.mcp["public"]
  to   = aws_lb_target_group.mcp_public[0]
}

moved {
  from = aws_lb_target_group.mcp["private"]
  to   = aws_lb_target_group.mcp_private[0]
}

resource "aws_lb_target_group" "mcp_public" {
  count                = var.enabled ? 1 : 0
  name                 = "${var.name}-${var.env}-public"
  port                 = var.port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.ecs_config.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/ready"
    port                = "traffic-port"
    matcher             = "200"
    interval            = 10
    timeout             = 4
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
  tags = local.tags
}

resource "aws_lb_target_group" "mcp_private" {
  count                = var.enabled ? 1 : 0
  name                 = "${var.name}-${var.env}-private"
  port                 = var.port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.ecs_config.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/ready"
    port                = "traffic-port"
    matcher             = "200"
    interval            = 10
    timeout             = 4
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
  tags = local.tags
}

locals {
  mcp_target_groups = var.enabled ? {
    public  = aws_lb_target_group.mcp_public[0].arn
    private = aws_lb_target_group.mcp_private[0].arn
  } : {}
}

resource "aws_ecs_task_definition" "mcp" {
  count                    = var.enabled ? 1 : 0
  family                   = local.family
  execution_role_arn       = aws_iam_role.execution[0].arn
  task_role_arn            = aws_iam_role.task[0].arn
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{
    name                   = var.name
    image                  = "${aws_ecr_repository.mcp.repository_url}@${coalesce(var.image_digest, "missing-digest")}"
    essential              = true
    user                   = "1000:1000"
    readonlyRootFilesystem = true
    stopTimeout            = 60
    portMappings           = [{ containerPort = var.port, hostPort = var.port, protocol = "tcp" }]
    environment = concat(
      [{ name = "NODE_ENV", value = "production" }],
      var.port == 4010 ? [] : [{ name = "MCP_PORT", value = tostring(var.port) }],
      [for name, value in var.plain_environment : { name = name, value = value }]
    )
    secrets = [for name, parameter in aws_ssm_parameter.runtime : {
      name = name, valueFrom = parameter.arn
    }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.mcp.name
        awslogs-region        = data.aws_region.current.id
        awslogs-stream-prefix = var.name
      }
    }
  }])
  tags = local.tags
  lifecycle {
    precondition {
      condition     = var.image_digest != null
      error_message = "Do not enable MCP until the qualified image digest is supplied."
    }
  }
}

resource "aws_ecs_service" "mcp" {
  count                              = var.enabled ? 1 : 0
  name                               = "${local.family}-service"
  cluster                            = var.ecs_config.cluster_id
  task_definition                    = aws_ecs_task_definition.mcp[0].arn
  launch_type                        = "FARGATE"
  desired_count                      = var.replicas
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = 60
  enable_execute_command             = false
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = var.ecs_config.subnets
    assign_public_ip = false
    security_groups  = [aws_security_group.mcp[0].id]
  }
  dynamic "load_balancer" {
    for_each = local.mcp_target_groups
    content {
      target_group_arn = load_balancer.value
      container_name   = var.name
      container_port   = var.port
    }
  }
  tags       = local.tags
  depends_on = [aws_iam_role_policy.execution, aws_lb_listener_rule.mcp_public, aws_lb_listener_rule.mcp_private]
}
