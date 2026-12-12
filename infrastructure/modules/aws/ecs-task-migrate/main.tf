# A one-off Fargate task that applies one database's Prisma migrations. It has
# no service: CI starts it with `aws ecs run-task` inside the VPC (the CI
# runners cannot reach Aurora), waits for it to stop and reads its exit code.
# Its image is built and pushed by GitHub Actions, not by Terraform.

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "${local.name_env}-logs"
  retention_in_days = var.log_retention_days
  tags              = local.tags
}

resource "aws_ecr_repository" "migrate" {
  name = local.family
  tags = local.tags
}

resource "aws_ecr_lifecycle_policy" "migrate" {
  repository = aws_ecr_repository.migrate.name

  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire more than 10 images"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 10
        }
        action = {
          type = "expire"
        }
      }
    ]
  })
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = local.family
  execution_role_arn       = var.task_execution_role_arn
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      # `image` is only a placeholder: CI never runs this revision as is. Each
      # run registers a copy pinned to the digest it pushed and runs that.
      name      = local.container_name
      image     = "${aws_ecr_repository.migrate.repository_url}:latest"
      essential = true
      # Referenced by ARN only: the values stay in SSM, out of Terraform state
      # and out of the task definition.
      secrets = [
        for name, parameter in var.secrets : {
          name      = name
          valueFrom = "arn:aws:ssm:${data.aws_region.current.id}:${data.aws_caller_identity.current.account_id}:parameter${parameter}"
        }
      ]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.migrate.name
          awslogs-region        = data.aws_region.current.id
          awslogs-stream-prefix = local.log_stream_prefix
        }
      }
      environment = []
      mountPoints = []
      volumesFrom = []
    }
  ])

  tags = local.tags
}
