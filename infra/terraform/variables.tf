variable "region" {
  description = "AWS region. eu-north-1 (Stockholm)"
  type        = string
  default     = "eu-north-1"
}

variable "project" {
  description = "Prefix for all resource names."
  type        = string
  default     = "job-platform"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,20}$", var.project))
    error_message = "Use 3-21 lowercase letters, digits and dashes, starting with a letter."
  }
}

# ------------------------------------------------------------------ database

variable "db_instance_class" {
  description = "RDS instance size. db.t4g.micro is the smallest."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = 20
}

variable "db_public_access" {
  description = "Make the database reachable from the internet, only from db_allowed_cidrs. Adds ~$3.6/month for a public IPv4."
  type        = bool
  default     = false
}

variable "db_allowed_cidrs" {
  description = "IP ranges allowed to connect when db_public_access = true, e.g. [\"203.0.113.10/32\"]."
  type        = list(string)
  default     = []
}

# ------------------------------------------------------------------ backend

variable "backend_package_dir" {
  description = "Folder with the built Lambda package."
  type        = string
  default     = "../build/backend"
}

variable "extra_cors_origins" {
  description = "Allowed browser origins besides the Amplify site, e.g. [\"http://localhost:5173\"] to use the cloud API from a local frontend."
  type        = list(string)
  default     = ["http://localhost:5173"]
}

variable "api_throttle_rate" {
  description = "API Gateway steady-state limit, requests per second. Protects the database and the bill."
  type        = number
  default     = 20
}

# ------------------------------------------------------------------ jobs

variable "schedules_enabled" {
  description = "Run the crawler and the matcher on their schedules."
  type        = bool
  default     = true
}

variable "crawler_schedule" {
  description = "EventBridge schedule in UTC. Default: every day 01:00 UTC = 03:00 Helsinki."
  type        = string
  default     = "cron(0 1 * * ? *)"
}

variable "crawler_command" {
  description = "Arguments for `python -m crawler`. Jobly: newest 30 listing pages; feeds: all employers."
  type        = list(string)
  default     = ["run", "all", "--max-pages", "30"]
}

variable "matcher_schedule" {
  description = "EventBridge schedule in UTC. Default: every day 04:00 UTC, after the crawler."
  type        = string
  default     = "cron(0 4 * * ? *)"
}

variable "matcher_command" {
  description = "Arguments for `python -m` in the matching image. --limit = Gemini requests per night; the daily budget of 100 is shared with the CV worker."
  type        = list(string)
  default     = ["matching.enrich_jobs", "--limit", "50"]
}

variable "gemini_api_key_parameter" {
  description = "SSM SecureString with the Gemini API key. Created by infra/scripts/set-secret.ps1"
  type        = string
  default     = "/job-platform/gemini-api-key"
}

variable "gemini_model" {
  type    = string
  default = "gemini-3.5-flash-lite"
}

# ------------------------------------------------------------------ CV worker

variable "worker_enabled" {
  description = "Run the CV worker (python -m matching.worker) as an always-on ECS service."
  type        = bool
  default     = true
}

variable "worker_use_spot" {
  description = "Run the worker on Fargate Spot."
  type        = bool
  default     = true
}

variable "worker_cpu" {
  description = "Worker vCPU units. It mostly waits for Gemini."
  type        = number
  default     = 256
}

variable "worker_memory" {
  description = "Worker memory in MB. The embedding model needs ~2 GB."
  type        = number
  default     = 2048
}

variable "worker_max_requests_per_day" {
  description = "Daily Gemini request cap of the worker (WORKER_MAX_REQUESTS_PER_DAY). Together with the matcher --limit: 100 a day."
  type        = number
  default     = 50
}

variable "log_retention_days" {
  type    = number
  default = 14
}
