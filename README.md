# SkillMarket

**Find tech jobs in Finland and see how your CV fits each role.**

SkillMarket brings job ads from Jobly, Greenhouse, Lever and Teamtailor into one search. Students and recent graduates can filter by location, work arrangement and employment type, compare roles against their CV and save the ones they want to revisit.

[Run locally](#run-locally) · [Try CV matching](#try-cv-matching) · [Architecture](#architecture) · [API reference](docs/api.md) · [Project guide](#project-guide)

## What does a match look like?

Imagine you’re looking for a **Junior Python Developer** role in Oulu. You’ve used Python in a university project and haven’t tried Docker yet. Should that stop you from applying?

Here’s an example from a fictional job ad.

| Skill | What the employer asks for | What SkillMarket found in your CV |
| --- | --- | --- |
| Python | Required | **Matched** · Your CV lists Python. |
| Docker | Nice to have | **Missing** · Docker doesn’t appear in your profile. |

In this case, Docker is optional. You can save the job, check the original posting and decide whether to apply. A missing skill means the matcher couldn’t find it in your CV. You may already have the experience.

The match score helps you compare jobs. When an ad has no identifiable required skills, SkillMarket leaves the score blank. The score doesn’t predict your chances of getting hired.

## Run locally

You’ll need **Node.js 24**, **npm** and **Docker Compose**. With sample jobs, you can search, create an account and save a listing without starting the crawler or the AI worker.

### 1. Start PostgreSQL and the API

From the repository root, copy `.env.example` to `.env` if you don’t already have one. Check that `DATABASE_URL` points to your local database. To load sample jobs, set `SEED_DB=true` **before the first start**.

```sh
docker compose up -d db
cd backend
npm ci
npm run dev
```

Open [the health check](http://localhost:3000/health). Once it returns `{"status":"ok"}`, try [the first five jobs](http://localhost:3000/jobs?page_size=5).

> **Already have a database?** Docker runs the initial migrations and optional seed scripts only when it creates an empty volume. Check the [migration list](docs/data-model.md#tables-and-migrations) and apply missing files in order. Restarting the container won’t load new scripts.

### 2. Start the web app

Set these values in `frontend/job-platform/.env.local`.

```dotenv
VITE_API_BASE_URL=http://localhost:3000
VITE_USE_MOCK_DATA=false
```

Open a second terminal at the repository root.

```sh
cd frontend/job-platform
npm ci
npm run dev
```

Open the URL Vite prints. If Vite uses a different port, update `CORS_ORIGIN` in the root `.env` to match the frontend URL and restart the API.

### 3. Check that everything connects

Sign in, open a job, save it and refresh the page. The job should still be marked as saved. You can remove it from the same account.

The web app supports saving and removing jobs. The API also supports [updating an application status or adding a note](docs/api.md#put-applicationsjob_id) and [deleting an account](docs/api.md#delete-authme). These actions currently have no controls in the web app.

## Try CV matching

1. Follow the [Python worker setup](matching/README.md). Point the worker at the same PostgreSQL database as the API. Make sure at least one active job has extracted requirements.
2. Sign in and upload a fictional, text-based PDF up to **4 MB**. The API accepts up to **30,000 characters** of extracted text.
3. Keep browsing while the worker builds the profile. The web app checks progress every three seconds. The profile can appear before the match list is ready.
4. Open a ranked job to compare required and optional skills. The job details page uses your **newest CV**. The ranked list belongs to the CV you selected.

**Before uploading a real CV**, read [how SkillMarket handles your data](docs/privacy.md). The API stores extracted text and discards the original PDF and filename. The worker replaces detected email addresses and phone numbers before sending text to Gemini. Names and other personal details can remain.

## Architecture

The API and Python worker share a PostgreSQL database. Once the API has extracted and saved the text, you can close the tab. The worker will finish the analysis in the background.

```mermaid
flowchart TD
    UI["React and TypeScript"] <-->|REST| API["Node.js and Express"]
    API <-->|"Accounts, CVs and results"| DB[("PostgreSQL and pgvector")]
    Crawler["Python crawler"] -->|"Job ads"| DB
    DB <-->|"Pending CVs, profiles and matches"| Worker["Python worker"]
    Worker <-->|"CV text and profiles"| Gemini["Gemini API"]
    DB <-->|"Job ads and requirements"| Extract["Job requirement extraction"]
    Extract <-->|"Job text and skills"| Gemini
```

Gemini helps extract skills from CVs and requirements from job ads. The matcher then compares skills using exact matches and a local embedding model. It can compare a CV with another job without sending the CV to Gemini again.

**What if you delete a CV during analysis?** The worker can only update the original record for the current processing attempt. If you delete it, the update affects zero rows and the worker drops the result. Your saved jobs stay in your account. The [worker contract](docs/cv-processing.md#why-a-deleted-cv-stays-deleted) explains how retries follow the same rule.

## Project guide

| If you’re working on… | Code | Documentation |
| --- | --- | --- |
| Web app | `frontend/job-platform/` | [Connect the web app](docs/Common.md#connect-the-web-app) |
| REST API and accounts | `backend/` | [Backend guide](docs/Common.md) · [All 19 endpoints](docs/api.md) |
| Job collection | `crawler/` | [Crawler setup](crawler/readme.md) · [Job sources](docs/job-sources.md) |
| CV profiles and matching | `matching/` | [Worker setup](matching/README.md) · [Processing and retries](docs/cv-processing.md) |
| Database and sample data | `migrations/` and `seeds/` | [Data model](docs/data-model.md) |
| AWS deployment | `infra/` | [Infrastructure and release checks](docs/infra.md) |

On AWS, Amplify hosts the web app, API Gateway routes requests to Lambda, and the worker runs on ECS Fargate. Both services use PostgreSQL on RDS. Docker initialization files live in `docker/` and helper scripts in `scripts/`.

### Testing

From `backend/`, run `npm test`. Check the skipped count as well as the passing count. Tests that write to PostgreSQL require a separate `TEST_DATABASE_URL`. The [backend checks](docs/Common.md#run-the-backend-checks) cover database setup, type checking, linting and the build.

---

Built at Oulu University of Applied Sciences (Oamk) for *Product Design and Implementation* by Kirill Cheremsin, Maksim Karovin, Aleksandr Starchenkov and Alicja Williams.
