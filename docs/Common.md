# SkillMarket backend

If you want to try the job search, start the API and PostgreSQL. That’s enough to browse jobs, create an account and save a listing. Start the Python worker when you want to turn an uploaded CV into a skills profile and job matches.

## Run locally

You’ll need Node.js 24, npm and Docker Compose. From the repository root, copy `.env.example` to `.env` if you don’t already have one. Check that `DATABASE_URL` points to your local database. For sample jobs, set `SEED_DB=true` **before the first start**.

```sh
docker compose up -d db
cd backend
npm ci
npm run dev
```

Open [the health check](http://localhost:3000/health). Once you see `{"status":"ok"}`, open [the first five jobs](http://localhost:3000/jobs?page_size=5). An empty list means the API can reach PostgreSQL but has no jobs to show.

Docker runs the initial migrations and optional seed scripts only on an empty volume. If you already have a database, check which migrations you’ve applied and run any missing files from `migrations/` in order. Restarting the container won’t load new scripts.

## Connect the web app

Set these values in `frontend/job-platform/.env.local` and restart Vite.

```dotenv
VITE_API_BASE_URL=http://localhost:3000
VITE_USE_MOCK_DATA=false
```

In a second terminal, start from the repository root.

```sh
cd frontend/job-platform
npm ci
npm run dev
```

Open the address Vite prints. If the browser blocks requests but the health check opens directly, compare your frontend address with `CORS_ORIGIN` in the root `.env`. Include the protocol and port, then restart the API.

## Try one complete flow

1. Sign in, open a job and save it. Refresh the page to check that the job stays saved.
2. Start the worker using `matching/README.md`. Point it at the same database as the API. Use a fictional, text-based PDF for the upload.
3. Wait for the skills profile, then open the matches. A profile can be ready before its scores arrive. You’ll need active jobs with extracted requirements to see results.
4. Open a job again. The details page compares it with your newest CV. Delete the CV and check that your saved job is still there.

The UI supports saving and removing jobs. To update a status, write a note or delete the account, use the [applications API](api.md#applications) or [account API](api.md#delete-authme).

## Run the backend checks

From `backend/`, run these commands.

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

Check the **skipped** count before you rely on a passing run. Read-only database tests use `DATABASE_URL`. Tests that write data need a separate, disposable `TEST_DATABASE_URL` with `test` in the database name. Apply the migrations and seed data to that database first.

The backend integration tests simulate the worker’s database updates. This lets us test a late result after deletion without calling Gemini. Run the Python tests separately when you change the worker.

## Find the right page

| I want to… | Read |
| --- | --- |
| Build a request or understand an error | [API reference](api.md) |
| Find out why a CV is still pending | [CV processing](cv-processing.md) |
| Map a job to the UI or trace a database record | [Data model](data-model.md) |
| Check an employer feed or a missing job | [Job sources](job-sources.md) |
| Explain what happens to a user’s data | [Privacy](privacy.md) |
| Check a release on AWS | [Infrastructure](infra.md) |
