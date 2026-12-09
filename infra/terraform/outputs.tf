output "region" {
  value = local.region
}

output "api_url" {
  description = "Backend API base URL."
  value       = aws_apigatewayv2_api.api.api_endpoint
}

output "frontend_url" {
  value = local.frontend_url
}

output "amplify_app_id" {
  value = aws_amplify_app.web.id
}

output "amplify_branch" {
  value = aws_amplify_branch.main.branch_name
}

output "api_function_name" {
  value = aws_lambda_function.api.function_name
}

output "ecr_repositories" {
  description = "Image repositories by job name."
  value       = { for k, r in aws_ecr_repository.jobs : k => r.repository_url }
}

output "ecr_registry" {
  value = "${local.account_id}.dkr.ecr.${local.region}.amazonaws.com"
}

output "batch_job_queue" {
  value = aws_batch_job_queue.jobs.name
}

output "batch_job_definitions" {
  value = { for k, d in aws_batch_job_definition.jobs : k => d.name }
}

output "batch_log_group" {
  value = aws_cloudwatch_log_group.jobs.name
}

output "api_log_group" {
  value = aws_cloudwatch_log_group.api.name
}

output "database_endpoint" {
  value = aws_db_instance.main.address
}

output "database_url_parameter" {
  description = "SSM parameter with the full connection URL (incl. password)."
  value       = aws_ssm_parameter.database_url.name
}

output "gemini_api_key_parameter" {
  value = var.gemini_api_key_parameter
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "worker_service" {
  description = "ECS service running the CV worker."
  value       = aws_ecs_service.worker.name
}
