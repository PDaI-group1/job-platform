# How SkillMarket stores jobs and user data

[Backend guide](Common.md) · [API](api.md) · [Feed mapping](job-sources.md#mapping-notes)

The same job has two identifiers. Use **`id`** in a page URL or API request. When importing a job, use **`source` and `source_job_id` together** to find the existing row. A new crawl can then update the listing without breaking saved jobs or links.

## Example record

This fictional listing shows the full object returned by `GET /jobs/3`. Each item in `GET /jobs` has the same fields. Match and application responses include shorter job summaries.

```json
{
  "id": 3,
  "title": "Junior Python Developer",
  "company_name": "Pohjoistech Oy",
  "location": "Oulu",
  "remote_type": "hybrid",
  "description": "Join our backend team building data pipelines for industrial IoT. Python, SQL and Docker experience is a plus.",
  "url": "https://example.com/jobs/12345",
  "source": "greenhouse",
  "published_at": "2026-11-09T08:30:00.000Z",
  "scraped_at": "2026-11-11T06:00:00.000Z",
  "source_job_id": "12345",
  "employment_type": "full_time",
  "skills": [
    "python",
    "sql",
    "docker"
  ],
  "language": "en",
  "salary_min": 3200,
  "salary_max": 3800,
  "salary_currency": "EUR",
  "salary_period": "month",
  "deadline_at": "2026-12-20T21:59:59.000Z",
  "is_active": true,
  "created_at": "2026-11-11T06:00:00.000Z",
  "updated_at": "2026-11-11T06:00:00.000Z"
}
```

## Reading a job

The API uses `snake_case` and JSON numbers for IDs and salaries. Render missing values as unknown. An employer who leaves the salary blank hasn’t offered a salary of zero.

| Field | Type and meaning |
| --- | --- |
| `id` | Integer. PostgreSQL assigns a `BIGINT` identity. |
| `title`, `url` | Required strings. The URL points to the original ad. |
| `source`, `source_job_id` | The source name and the external posting ID. Source names include `jobly`, `greenhouse`, `lever` and `teamtailor`. |
| `company_name`, `location` | Optional strings. A location can include several cities, such as “Helsinki, Oulu”. |
| `remote_type` | `onsite`, `hybrid`, `remote` or `null` if unspecified. |
| `employment_type` | `full_time`, `part_time`, `internship`, `temporary`, `contract` or `null`. |
| `description` | Plain text with HTML removed. Some sources omit it. |
| `skills` | Lowercase skill tags. The API returns an array, even when it’s empty. |
| `language` | Language of the ad, for example `fi`, `en` or `sv`. |
| `salary_min`, `salary_max` | Optional numeric bounds. Check each separately. |
| `salary_currency`, `salary_period` | Currency code, default `EUR`, and a period of `hour`, `month` or `year` when known. |
| `published_at`, `deadline_at` | Publication date and application deadline from the source, when available. |
| `scraped_at` | The last time the crawler saw the listing. |
| `is_active` | Whether SkillMarket currently treats the listing as open. Saved jobs can become inactive. |
| `created_at`, `updated_at` | When PostgreSQL created and last updated the row. |

Clients can rely on `id`, `title`, `url`, `source` and `scraped_at` being present and `skills` being an array. Handle missing optional values as `null`. PostgreSQL stores timestamps as `TIMESTAMPTZ` and the API uses ISO 8601 UTC strings.

The crawler writes with `ON CONFLICT (source, source_job_id) DO UPDATE`. This prevents duplicates from repeat imports of the same source ID. The same role advertised on two platforms can still produce two records. The worker compares `jobs.content_hash` with `job_requirements.source_hash` to decide when to extract requirements again. The worker compares `jobs.content_hash` with `job_requirements.source_hash` to decide when to extract requirements again. The API leaves `content_hash` and `raw_data` out of job responses.

## Tables and migrations

Run the SQL files in `migrations/` in numerical order. Each row below shows what that change introduced.

| File | Tables and relationships |
| --- | --- |
| `001_create_jobs.sql` | `jobs` holds the listings that everyone can browse. |
| `002_cvs.sql` | `cvs` keeps the extracted text, profile and processing state. |
| `003_job_requirements.sql` | `job_requirements` holds the extracted requirements for a job. A newly collected job may have no requirements yet. |
| `004_skill_embeddings.sql` | `skill_embeddings` caches vectors for comparing skills with pgvector. |
| `005_users_sessions.sql` | `users` owns `sessions` and `cvs`. CV access now follows the account. |
| `006_cv_job_matches.sql` | `cv_job_matches` holds one result per CV and job. `cvs.matches_updated_at` marks a completed matching run. |
| `007_applications.sql` | `applications` holds one saved job or application per user and job. |

## Why a saved job survives a CV change

A match belongs to a **CV and job**. An application belongs to a **user and job**. Deleting your CV removes its scores, while the saved job and your interview notes remain available. Deleting the account removes both sets of records through cascading foreign keys.

See [CV processing](cv-processing.md) for what happens to a result that arrives after deletion and [privacy](privacy.md) for the full list of records the application removes.
