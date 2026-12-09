mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_region" {
    defaults = { region = "eu-north-1", name = "eu-north-1" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["eu-north-1a", "eu-north-1b", "eu-north-1c"] }
  }
  mock_resource "aws_amplify_app" {
    defaults = { id = "d1abc", default_domain = "d1abc.amplifyapp.com" }
  }
  mock_resource "aws_db_instance" {
    defaults = { address = "job-platform-db.abc.eu-north-1.rds.amazonaws.com" }
  }
  mock_resource "aws_ssm_parameter" {
    defaults = { arn = "arn:aws:ssm:eu-north-1:123456789012:parameter/job-platform/database-url" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_batch_compute_environment" {
    defaults = { arn = "arn:aws:batch:eu-north-1:123456789012:compute-environment/mock" }
  }
  mock_resource "aws_batch_job_queue" {
    defaults = { arn = "arn:aws:batch:eu-north-1:123456789012:job-queue/job-platform" }
  }
  mock_resource "aws_batch_job_definition" {
    defaults = { arn = "arn:aws:batch:eu-north-1:123456789012:job-definition/mock:1" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = { repository_url = "123456789012.dkr.ecr.eu-north-1.amazonaws.com/job-platform/mock" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:eu-north-1:123456789012:log-group:mock" }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = {
      id  = "arn:aws:ecs:eu-north-1:123456789012:cluster/job-platform"
      arn = "arn:aws:ecs:eu-north-1:123456789012:cluster/job-platform"
    }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:eu-north-1:123456789012:task-definition/job-platform-worker:1" }
  }
  mock_resource "aws_lambda_function" {
    defaults = {
      arn        = "arn:aws:lambda:eu-north-1:123456789012:function:job-platform-api"
      invoke_arn = "arn:aws:apigateway:eu-north-1:lambda:path/2015-03-31/functions/arn:aws:lambda:eu-north-1:123456789012:function:job-platform-api/invocations"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      api_endpoint  = "https://abc123.execute-api.eu-north-1.amazonaws.com"
      execution_arn = "arn:aws:execute-api:eu-north-1:123456789012:abc123"
    }
  }
}

variables {
  backend_package_dir = "tests/fixtures/backend"
}

run "defaults" {
  command = apply

  assert {
    condition     = aws_lambda_function.api.runtime == "nodejs24.x" && aws_lambda_function.api.handler == "dist/lambda.handler"
    error_message = "Lambda must run backend/src/lambda.ts on Node.js 24"
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.CORS_ORIGIN == "https://main.d1abc.amplifyapp.com,http://localhost:5173"
    error_message = "CORS must allow the Amplify site and the local Vite dev server"
  }
  assert {
    condition     = endswith(aws_lambda_function.api.environment[0].variables.DATABASE_URL, "@job-platform-db.abc.eu-north-1.rds.amazonaws.com:5432/jobplatform?sslmode=require")
    error_message = "The API must connect to RDS over TLS"
  }
  assert {
    condition     = aws_db_instance.main.publicly_accessible == false && length(aws_vpc_security_group_ingress_rule.db_from_admins) == 0
    error_message = "The database must be private by default"
  }
  assert {
    condition     = aws_db_instance.main.instance_class == "db.t4g.micro" && aws_db_instance.main.multi_az == false
    error_message = "Smallest database by default"
  }
  assert {
    condition = alltrue([
      for s in jsondecode(aws_batch_job_definition.jobs["matcher"].container_properties).secrets :
      contains(["DATABASE_URL", "GEMINI_API_KEY"], s.name)
    ]) && length(jsondecode(aws_batch_job_definition.jobs["matcher"].container_properties).secrets) == 2
    error_message = "The matcher needs the database URL and the Gemini key as secrets"
  }
  assert {
    condition     = jsondecode(aws_batch_job_definition.jobs["matcher"].container_properties).secrets[1].valueFrom == "arn:aws:ssm:eu-north-1:123456789012:parameter/job-platform/gemini-api-key"
    error_message = "Gemini key parameter ARN is built from the parameter name"
  }
  assert {
    condition     = jsondecode(aws_batch_job_definition.jobs["crawler"].container_properties).command == ["run", "all", "--max-pages", "30"]
    error_message = "Crawler command"
  }
  assert {
    condition     = jsondecode(aws_batch_job_definition.jobs["crawler"].container_properties).networkConfiguration.assignPublicIp == "ENABLED"
    error_message = "Fargate tasks need a public IP: there is no NAT gateway"
  }
  assert {
    condition     = aws_batch_compute_environment.fargate["spot"].compute_resources[0].type == "FARGATE_SPOT" && aws_batch_job_queue.jobs.compute_environment_order[0].order == 1
    error_message = "Fargate Spot first"
  }
  assert {
    condition     = output.api_url == "https://abc123.execute-api.eu-north-1.amazonaws.com"
    error_message = "API URL output"
  }
  assert {
    condition     = aws_cloudwatch_event_rule.jobs["crawler"].state == "ENABLED" && aws_cloudwatch_event_rule.jobs["matcher"].state == "ENABLED"
    error_message = "Schedules are on by default"
  }
  assert {
    condition     = output.frontend_url == "https://main.d1abc.amplifyapp.com"
    error_message = "Frontend URL"
  }
  assert {
    condition = (
      jsondecode(aws_batch_job_definition.jobs["matcher"].container_properties).command == ["matching.enrich_jobs", "--limit", "50"]
      && contains(jsondecode(aws_batch_job_definition.jobs["matcher"].container_properties).resourceRequirements, { type = "MEMORY", value = "2048" })
    )
    error_message = "The matcher job runs enrich_jobs with 2 GB for the embedding model"
  }
  assert {
    condition     = aws_ecs_service.worker.desired_count == 1 && one([for c in aws_ecs_service.worker.capacity_provider_strategy : c.capacity_provider]) == "FARGATE_SPOT"
    error_message = "One always-on worker on Fargate Spot by default"
  }
  assert {
    condition     = aws_ecs_service.worker.deployment_maximum_percent == 100 && aws_ecs_service.worker.network_configuration[0].assign_public_ip
    error_message = "Never two workers at once; public IP because there is no NAT"
  }
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].command == ["matching.worker"]
      && endswith(jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].image, "/job-platform/mock:latest")
      && aws_ecs_task_definition.worker.memory == "2048"
    )
    error_message = "The worker runs matching.worker from the matcher image with 2 GB"
  }
  assert {
    condition = (
      join(",", sort([for s in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].secrets : s.name])) == "DATABASE_URL,GEMINI_API_KEY"
      && join(",", sort([for e in jsondecode(aws_ecs_task_definition.worker.container_definitions)[0].environment : e.name])) == "GEMINI_MODEL,WORKER_MAX_REQUESTS_PER_DAY"
    )
    error_message = "Worker environment: DATABASE_URL, GEMINI_API_KEY, GEMINI_MODEL, WORKER_MAX_REQUESTS_PER_DAY"
  }
}

run "admin_access_and_manual_jobs" {
  command = apply

  variables {
    db_public_access  = true
    db_allowed_cidrs  = ["203.0.113.10/32"]
    schedules_enabled = false
    worker_enabled    = false
    worker_use_spot   = false
  }

  assert {
    condition     = aws_db_instance.main.publicly_accessible && length(aws_vpc_security_group_ingress_rule.db_from_admins) == 1
    error_message = "Admin access opens the database to the listed addresses only"
  }
  assert {
    condition     = aws_cloudwatch_event_rule.jobs["crawler"].state == "DISABLED"
    error_message = "schedules_enabled = false disables the rules"
  }
  assert {
    condition     = aws_ecs_service.worker.desired_count == 0 && one([for c in aws_ecs_service.worker.capacity_provider_strategy : c.capacity_provider]) == "FARGATE"
    error_message = "worker_enabled = false stops the worker; worker_use_spot = false uses on-demand Fargate"
  }
}

run "invalid_project_name" {
  command = plan

  variables {
    project = "Job_Platform"
  }

  expect_failures = [var.project]
}
