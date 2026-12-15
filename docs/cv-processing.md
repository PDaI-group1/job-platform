# How a CV becomes a list of matches

[Backend guide](Common.md) · [Upload API](api.md#cvs) · [Match responses](api.md#matches) · [Privacy](privacy.md)

A user can upload a CV, close the tab and come back later. PostgreSQL keeps track of the work. The Node.js API accepts the upload and serves results. The Python worker in `matching/worker.py` picks up the text, builds a profile and compares it with active jobs.

## From upload to profile

1. The API checks the session and reads one PDF in memory. It extracts the text, normalizes Unicode to NFC and line endings to LF, and keeps 1–30,000 Unicode code points. A scan without extractable text fails before the API creates a row.
2. The API inserts the text and owner into `cvs`. It returns `201` with status `pending` and discards the PDF and filename.
3. The worker claims a row, sets `processing` and calls `matching.cv_extract.build_cv_profile`. It removes email addresses and phone numbers before sending the text to Gemini. Names may remain.
4. The worker writes either `done` with a profile or `failed` with a short technical reason. The API exposes a user-friendly error message on failure. The web app checks the status every three seconds while it waits.

## Who writes each field

| Field in `cvs` | Owner | Purpose |
| --- | --- | --- |
| `id`, `created_at`, `updated_at` | PostgreSQL | Record identity and timestamps. A trigger maintains `updated_at`. |
| `user_id`, `text` | API | Identify the owner and store the extracted text. |
| `profile_status` | API, then worker | The API starts the CV in `pending`. The worker handles the remaining transitions. |
| `attempts`, `processing_started_at` | Worker | Identify the current attempt and spot a stalled one. |
| `profile`, `profile_model` | Worker | Store the JSON profile and the extraction model that produced it. A completed profile must have a value. |
| `profile_error`, `profile_updated_at` | Worker | Record a short diagnostic without CV text and when the attempt finished. |
| `matches_updated_at` | Worker | Mark the first complete matching run, even if it found no eligible jobs. |

## Claim one CV

The worker claims the oldest available CV in a single statement. `SKIP LOCKED` lets another worker pick a different row. Keep both `id` and `attempts` from the result. Finish the claim transaction before calling the external service.

```sql
UPDATE cvs
SET profile_status = 'processing',
    attempts = attempts + 1,
    processing_started_at = now()
WHERE id = (
    SELECT id FROM cvs
    WHERE profile_status = 'pending'
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED
)
RETURNING id, attempts, text;
```

## Why a deleted CV stays deleted

Suppose attempt 1 takes too long. The worker returns the CV to the queue and attempt 2 starts. If attempt 1 finishes a few seconds later, it still has the right CV ID but the wrong attempt number. The database ignores that write.

The same check covers deletion. Once the user deletes the CV, there’s no row left to update. **Zero updated rows means discard the result.** Never insert a replacement CV.

Both success and failure use this guard. These SQL examples use descriptive placeholders for bound values.

```sql
UPDATE cvs
SET profile_status = 'done',
    profile = $profile_json,
    profile_model = $model,
    profile_error = NULL,
    profile_updated_at = now()
WHERE id = $id AND profile_status = 'processing' AND attempts = $attempt;
```

```sql
UPDATE cvs
SET profile_status = 'failed',
    profile = NULL,
    profile_model = $model,
    profile_error = $short_reason,
    profile_updated_at = now()
WHERE id = $id AND profile_status = 'processing' AND attempts = $attempt;
```

A `ValueError` for empty or oversized text is permanent. Mark it as failed. The worker controls timeouts and retry limits for temporary errors. A stalled attempt can return to `pending` while retries remain. Once it reaches the limit, mark it as `failed`.

<a name="matches-20-21"></a>

<a name="matches-20-21"></a>

## Matches

A profile with `profile_status = 'done'` can still have `matches_updated_at IS NULL`. That’s how the worker finds a CV whose matching run needs another attempt. The API reports `pending` for matches during this gap.

The worker calls `matching.match.match_cv_to_job` for active jobs with extracted requirements. It uses local embeddings for this comparison. Gemini handles extraction earlier in the process.

In `matching/match_store.py`, the worker writes all comparisons for one CV and marks the run complete **in one transaction**. Repeat the insert for each eligible job, then update the timestamp once, even if there were no jobs.

```sql
INSERT INTO cv_job_matches (cv_id, job_id, score, result, model)
VALUES ($cv_id, $job_id, $score, $result_json, $model)   -- one row per job
ON CONFLICT (cv_id, job_id) DO UPDATE
SET score = EXCLUDED.score, result = EXCLUDED.result,
    model = EXCLUDED.model, computed_at = now();

UPDATE cvs SET matches_updated_at = now() WHERE id = $cv_id;
```

| Field in `cv_job_matches` | Meaning |
| --- | --- |
| `cv_id`, `job_id` | Together these identify one comparison. A retry updates the same pair. |
| `score` | A number from 0 to 100, or `NULL` if the job has no must-have skills. Keep it consistent with the score in `result`. |
| `result` | The serialized `MatchResult` with `score`, `note`, `must_have`, `nice_to_have` and `languages`. |
| `model`, `computed_at` | The embedding model and the time of comparison. |

If the user deletes the CV during a match write, the insert can fail with foreign key error `23503`. Roll back the transaction and discard those results. If a new job gains requirements later, `save_match_for_job` compares it with existing profiles without changing their `matches_updated_at`.

## Find a stalled upload

Check the CV by its internal ID. This query leaves the CV text and profile out of the result. Replace `12` with the test CV’s ID.

```sql
SELECT id, profile_status, attempts, processing_started_at,
       profile_updated_at, matches_updated_at
FROM cvs
WHERE id = 12;
```

| Observation | Next check |
| --- | --- |
| `pending` with no attempts | Check that the [worker is running](infra.md) against the same database as the API. |
| `processing` for longer than expected | Check when the current attempt started and look for a retry in the worker logs. |
| `failed` | Check the worker’s error type. Keep technical diagnostics out of the client response. |
| `done` with no matching timestamp | Check the matching run and its retries. |
| Timestamp present but no results | Check active jobs and their extracted requirements. An empty result can be correct. |
