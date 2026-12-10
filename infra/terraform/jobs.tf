locals {
  jobs = {
    crawler = {
      command = var.crawler_command
      vcpu    = "0.25"
      memory  = "1024"
      timeout = 4 * 3600
      secrets = { DATABASE_URL = aws_ssm_parameter.database_url.arn }
      env     = { CRAWLER_LOG_LEVEL = "INFO" }
    }
    matcher = {
      command = var.matcher_command
      vcpu    = "0.5"
      memory  = "2048"
      timeout = 3600
      secrets = local.matching_secrets
      env     = { GEMINI_MODEL = var.gemini_model }
    }
    migrate = {
      command = []
      vcpu    = "0.25"
      memory  = "512"
      timeout = 600
      secrets = { DATABASE_URL = aws_ssm_parameter.database_url.arn }
      env     = {}
    }
  }

  matching_secrets = {
    DATABASE_URL   = aws_ssm_parameter.database_url.arn
    GEMINI_API_KEY = local.gemini_parameter_arn
  }

  gemini_parameter_arn = "arn:aws:ssm:${local.region}:${local.account_id}:parameter/${trimprefix(var.gemini_api_key_parameter, "/")}"
}

# ------------------------------------------------------------------ images

resource "aws_ecr_repository" "jobs" {
  for_each = local.jobs

  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true
}

resource "aws_ecr_lifecycle_policy" "jobs" {
  for_each   = aws_ecr_repository.jobs
  repository = each.value.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 5 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 5
      }
      action = { type = "expire" }
    }]
  })
}

# ------------------------------------------------------------------ permissions

resource "aws_iam_role" "batch_execution" {
  name = "${local.name}-batch-execution"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "batch_execution" {
  role       = aws_iam_role.batch_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "batch_secrets" {
  name = "read-job-secrets"
  role = aws_iam_role.batch_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameters"]
      Resource = [aws_ssm_parameter.database_url.arn, local.gemini_parameter_arn]
    }]
  })
}

resource "aws_cloudwatch_log_group" "jobs" {
  name              = "/aws/batch/${local.name}"
  retention_in_days = var.log_retention_days
}

# ------------------------------------------------------------------ Batch

resource "aws_batch_compute_environment" "fargate" {
  for_each = {
    spot     = "FARGATE_SPOT"
    ondemand = "FARGATE"
  }

  name = "${local.name}-${each.key}"
  type = "MANAGED"

  compute_resources {
    type               = each.value
    max_vcpus          = 2
    subnets            = aws_subnet.public[*].id
    security_group_ids = [aws_security_group.batch.id]
  }
}

resource "aws_batch_job_queue" "jobs" {
  name     = local.name
  state    = "ENABLED"
  priority = 1

  compute_environment_order {
    order               = 1
    compute_environment = aws_batch_compute_environment.fargate["spot"].arn
  }

  compute_environment_order {
    order               = 2
    compute_environment = aws_batch_compute_environment.fargate["ondemand"].arn
  }
}

resource "aws_batch_job_definition" "jobs" {
  for_each = local.jobs

  name                  = "${local.name}-${each.key}"
  type                  = "container"
  platform_capabilities = ["FARGATE"]

  timeout {
    attempt_duration_seconds = each.value.timeout
  }

  retry_strategy {
    attempts = 2
  }

  container_properties = jsonencode({
    image            = "${aws_ecr_repository.jobs[each.key].repository_url}:latest"
    command          = each.value.command
    executionRoleArn = aws_iam_role.batch_execution.arn

    resourceRequirements = [
      { type = "VCPU", value = each.value.vcpu },
      { type = "MEMORY", value = each.value.memory },
    ]

    runtimePlatform              = { operatingSystemFamily = "LINUX", cpuArchitecture = "X86_64" }
    networkConfiguration         = { assignPublicIp = "ENABLED" }
    fargatePlatformConfiguration = { platformVersion = "LATEST" }

    environment = [for k, v in each.value.env : { name = k, value = v }]
    secrets     = [for k, v in each.value.secrets : { name = k, valueFrom = v }]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.jobs.name
        "awslogs-region"        = local.region
        "awslogs-stream-prefix" = each.key
      }
    }
  })
}

# ------------------------------------------------------------------ schedules

resource "aws_iam_role" "scheduler" {
  name = "${local.name}-scheduler"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  name = "submit-batch-jobs"
  role = aws_iam_role.scheduler.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["batch:SubmitJob"]
      Resource = concat(
        [aws_batch_job_queue.jobs.arn],
        [for name in keys(local.scheduled) : "arn:aws:batch:${local.region}:${local.account_id}:job-definition/${local.name}-${name}:*"],
      )
    }]
  })
}

locals {
  scheduled = {
    crawler = var.crawler_schedule
    matcher = var.matcher_schedule
  }
}

resource "aws_cloudwatch_event_rule" "jobs" {
  for_each = local.scheduled

  name                = "${local.name}-${each.key}"
  description         = "Start the ${each.key} job"
  schedule_expression = each.value
  state               = var.schedules_enabled ? "ENABLED" : "DISABLED"
}

resource "aws_cloudwatch_event_target" "jobs" {
  for_each = local.scheduled

  rule     = aws_cloudwatch_event_rule.jobs[each.key].name
  arn      = aws_batch_job_queue.jobs.arn
  role_arn = aws_iam_role.scheduler.arn

  batch_target {
    job_definition = aws_batch_job_definition.jobs[each.key].arn
    job_name       = "${each.key}-scheduled"
  }
}
