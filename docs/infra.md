# Running SkillMarket on AWS

[Backend guide](Common.md) · [API reference](api.md) · [Worker contract](cv-processing.md)

A successful `GET /health` tells you that the API can reach PostgreSQL. You can still have a broken CV workflow or an empty job list. Each part of the application has its own check.

| Component | Where it runs | What to check |
| --- | --- | --- |
| React frontend | Amplify | Does the browser call the intended API URL? |
| Express API | API Gateway and Lambda | Can you sign in and open a job? |
| PostgreSQL with pgvector | RDS | Are the expected migrations present? |
| Python worker | ECS Fargate | Does a new CV move beyond `pending`? |
| Scheduled crawler | AWS scheduled task | Are the latest jobs reaching the database? |

## Before a release

All paths below start at the repository root. Deployment is manual. A merge to `main` runs checks, and the team deploys separately.

1. Check the target AWS account, region and Terraform plan before using `infra/scripts/deploy.ps1`.
2. Check the migration job in `infra/docker/migrate.sh`. It records applied files in `schema_migrations`. Compare the entries with the [migration list](data-model.md#tables-and-migrations). On an older database, confirm that `job_requirements` has the expected `status` and `requirements` columns. Migration 002 belongs to CVs and 003 to job requirements.
3. Confirm that the API and worker use the same database. The worker also needs `GEMINI_API_KEY` and its `GEMINI_MODEL` setting. Keep credentials out of the frontend and deployment logs.
4. Find the API address in the Terraform outputs defined in `infra/terraform/outputs.tf`. Use it as `VITE_API_BASE_URL` when building the frontend. Check that `CORS_ORIGIN` includes the exact Amplify origin.

## Check the deployed app

Use a test account and a fictional CV. Open the deployed site, search for a job, sign in and upload the CV. Wait for a profile and open a job with known requirements. Check the skill breakdown, save the job and refresh. Finally, open the job URL directly in a new tab to check that routing works.

## If one step fails

| Symptom | First check |
| --- | --- |
| Health check returns 503 | Check the Lambda database connection and RDS availability. |
| The API responds directly but the browser blocks it | Compare the browser’s origin with `CORS_ORIGIN` and the built app’s API address. |
| An upload fails only in AWS | Check the PDF size and the API response. SkillMarket limits PDFs to 4 MB to leave room for base64 encoding and request metadata in the Lambda event. |
| The profile stays pending | Inspect the worker task and the database it reads. Use the CV ID to follow the request. |
| The profile is ready but the list is empty | Check [match readiness](cv-processing.md#matches) and whether active jobs have requirements. |
| Closed vacancies still appear | Check the scheduled crawler’s `--deactivate-missing` setting and the [feed rules](job-sources.md#when-a-job-disappears). |

The local API and Lambda use the same Express app. `backend/src/lambda.ts` adapts the AWS event and limits each Lambda instance’s connection pool to two connections. Each additional instance can open its own pool.
