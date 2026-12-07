# Job platform API

REST API for job postings, user accounts and CVs, backed by PostgreSQL. Code lives in _backend/_.

Base URL locally: **http://localhost:3000**. All responses are JSON in _snake_case_.
A job object has exactly the fields described in [data-model.md](data-model.md).

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Service status; OK only when the database is reachable |
| GET | `/jobs` | Paginated list of jobs, newest first, with search and filters |
| GET | `/jobs/:id` | One job by internal _id_ |
| GET | `/stats` | Catalog totals for the dashboard cards |
| POST | `/auth/register` | Create an account and log in |
| POST | `/auth/login` | Log in with nickname or email |
| POST | `/auth/logout` | 🔒 End the current session |
| GET | `/auth/me` | 🔒 The logged-in user |
| DELETE | `/auth/me` | 🔒 Delete the account and all of its data |
| POST | `/cvs` | 🔒 Upload a CV as PDF; the text is extracted and queued for profiling |
| GET | `/cvs` | 🔒 The user's CVs, newest first |
| GET | `/cvs/:id` | 🔒 Processing status and, when done, the skills profile |
| DELETE | `/cvs/:id` | 🔒 Delete a CV with its text and profile |
| GET | `/cvs/:id/matches` | 🔒 How well the CV fits each job, best first |
| GET | `/jobs/:id/match` | 🔒 How well the user's newest CV fits one job |
| GET | `/applications` | 🔒 Saved jobs and tracked applications |
| GET | `/applications/:job_id` | 🔒 The user's application for one job |
| PUT | `/applications/:job_id` | 🔒 Save a job, or change its status or note |
| DELETE | `/applications/:job_id` | 🔒 Unsave a job / stop tracking it |

🔒 needs a logged-in user: header `Authorization: Bearer <token>` (see [Accounts](#accounts)).

### GET /health

| Status | Body |
|---|---|
| 200 | `{"status": "ok"}` |
| 503 | `{"status": "error", "database": "unreachable"}` |

### GET /jobs

All query parameters are optional and combine with AND. Unknown parameters are ignored.
Empty values (e.g. `q=`) are treated as not set. Each parameter may appear only once.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `page` | integer 1–100000 | `1` | Page number, 1-based |
| `page_size` | integer 1–100 | `20` | Jobs per page |
| `q` | string, max 200 chars | — | Case-insensitive substring search in `title`, `description`, `company_name` and `location` |
| `location` | string, max 100 chars | — | Case-insensitive substring of `location`, e.g. `oulu` matches `"Oulu"` and `"Helsinki, Oulu"` |
| `employment_type` | enum | — | `full_time`, `part_time`, `internship`, `temporary`, `contract` |
| `remote_type` | enum | — | `onsite`, `hybrid`, `remote` |
| `is_active` | `true` \| `false` | — | Without it both active and inactive jobs are returned |
| `sort` | `newest` \| `company_name` | `newest` | Order of the results, see below |

**Order:**

| `sort` | Order |
|---|---|
| `newest` | `published_at` descending, jobs without `published_at` last |
| `company_name` | `company_name` A–Z ignoring case, jobs without a company last; then newest first |

Both end with `id` descending, so the order is stable between pages.

**Response 200:**

```json
{
  "data": [
    { "id": 3, "title": "Ohjelmistokehittäjä, harjoittelu", "...": "all job fields" }
  ],
  "pagination": {
    "page": 1,
    "page_size": 20,
    "total": 8,
    "total_pages": 1
  }
}
```

`total` is the number of jobs matching the filters. A page past the end returns `"data": []` with status 200.

Example: `GET /jobs?q=developer&location=oulu&employment_type=full_time&sort=company_name&page=1&page_size=20`

### GET /jobs/:id

| Status | When |
|---|---|
| 200 | The job object (not wrapped), see the example in [data-model.md](data-model.md#example-record) |
| 400 | `id` is not a positive integer |
| 404 | No job with this `id` |

Inactive jobs are returned too, with `"is_active": false`.

### GET /stats

Totals for the whole catalog. Search and filters do not affect them; the number of
search results is `pagination.total` of `GET /jobs`. Query parameters are ignored.

**Response 200:**

```json
{
  "total": 150,
  "active": 132,
  "companies": 24
}
```

| Field | Description |
|---|---|
| `total` | All jobs in the database, active and inactive |
| `active` | Jobs with `is_active = true` |
| `companies` | Distinct `company_name` values, ignoring case and surrounding spaces; jobs without a company are not counted |

Errors: `503` / `500` as for the other endpoints.

## Accounts

Simple user accounts (#23). A session is a random token that the client sends as
`Authorization: Bearer <token>`. Only its SHA-256 is stored, and passwords only as scrypt
hashes. A session lasts 30 days; logging out ends it.

| Field | Rule |
|---|---|
| `nickname` | 3–30 characters: letters, digits, `_`, `.`, `-`; unique ignoring case |
| `email` | a valid email address, at most 254 characters; unique ignoring case |
| `password` | 8–128 characters |

### POST /auth/register

Body (JSON): `{ "nickname": "maija_e", "email": "maija@example.com", "password": "…" }`

**Response 201** (the user is logged in at once):

```json
{
  "user": { "id": 7, "nickname": "maija_e", "email": "maija@example.com", "created_at": "2026-12-07T10:00:00.000Z" },
  "token": "q2Xb…43 characters…",
  "expires_at": "2027-01-06T10:00:00.000Z"
}
```

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_parameter` | A field is missing or breaks the rules; `details.parameter` names it |
| 409 | `already_exists` | Nickname or email is taken; `details.parameter` says which |

### POST /auth/login

Body (JSON): `{ "nickname": "maija_e", "password": "…" }`. `nickname` may also be the email.

**Response 200:** the same shape as for register. Wrong nickname or password: **401**
`invalid_credentials`, with the same message in both cases.

### POST /auth/logout

🔒 Ends the session of the token that was sent. **204**.

### GET /auth/me

🔒 **200** `{ "user": { "id", "nickname", "email", "created_at" } }`. Use it on page load to
check whether a saved token is still valid; **401** means the user has to log in again.

### DELETE /auth/me

🔒 Deletes the account and everything that belongs to it: sessions, CVs with their profiles and
matches, and applications (#26). Body (JSON): `{ "password": "…" }`, asked again so that a
session token alone is not enough. **204**; **400** without a password; **401**
`invalid_credentials` for a wrong password. What is stored and deleted:
[privacy.md](privacy.md).

## CVs

Upload a CV (#18). Every CV endpoint needs a logged-in user, and a CV is visible only to the
account that uploaded it. The API extracts the text from the PDF and stores only the text; the
PDF and its file name are not kept. A separate worker builds the skills profile; how the two
work together is described in [cv-processing.md](cv-processing.md).

> The polling interval (3 seconds) is a proposal.

### POST /cvs

`multipart/form-data` with exactly one field, `file`: the PDF, at most 4 MB (the AWS request limit, see `max_pdf_mb` in `cv_routes.ts`).

**Response 201:**

```json
{
  "id": 12,
  "status": "pending",
  "text_length": 1834,
  "created_at": "2026-11-28T10:15:00.000Z"
}
```

`text_length` is the number of characters of the extracted text.

The text keeps the PDF's line breaks (LF), Finnish and other letters as they are; empty lines
between paragraphs are not kept. A PDF is rejected before anything is stored when:

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_parameter` | No file, more than one file, other form fields, or a field other than `file` |
| 413 | `file_too_large` | The file is larger than 4 MB (`details.max_bytes`) |
| 415 | `unsupported_file_type` | The file is not a PDF (checked by content, not by name) |
| 422 | `invalid_pdf` | The PDF is damaged or password-protected |
| 422 | `cv_no_text` | No text could be extracted, e.g. a scanned document |
| 422 | `cv_text_too_long` | More than 30 000 characters of text (`details.max_length`); the text is not cut |

### GET /cvs

🔒 **200** `{ "data": [ <CV>, … ] }`, the user's CVs newest first, each in the shape of
`GET /cvs/:id`. Use the first one as the current CV.

### GET /cvs/:id

**Response 200:**

```json
{
  "id": 12,
  "status": "done",
  "profile": {
    "skills": ["JavaScript", "PostgreSQL"],
    "experience": [{ "title": "Junior-ohjelmistokehittäjä", "years": 1 }],
    "education": ["Tietojenkäsittelytieteen kandidaatti"],
    "languages": [{ "code": "fi", "level": "native" }],
    "skill_matches": [{ "raw": "JavaScript", "label": "JavaScript", "score": 1 }]
  },
  "error": null,
  "text_length": 1834,
  "created_at": "2026-11-28T10:15:00.000Z",
  "updated_at": "2026-11-28T10:15:09.000Z"
}
```

| `status` | `profile` | `error` |
|---|---|---|
| `pending` | `null` | `null` — waiting for the worker |
| `processing` | `null` | `null` — the worker is building the profile |
| `done` | the profile, see `CVProfile` in `matching/cv_schemas.py` | `null` |
| `failed` | `null` | a short message that can be shown to the user |

Poll while the status is `pending` or `processing` (proposal: every 3 seconds).

### DELETE /cvs/:id

**204** with no body. The text and the profile are removed from the database, also while the
worker is still processing the CV.

### Access errors

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_parameter` | `id` is not a positive integer |
| 401 | `unauthorized` | Not logged in, or the session expired |
| 404 | `not_found` | No CV with this `id`, or it belongs to another user |

## Matches

How well a CV fits jobs (#21). The matching worker computes them after the CV profile is done
(see [cv-processing.md](cv-processing.md#matches-20-21)); the API only reads them. Only active
jobs are listed.

`status` describes where the matches are:

| `status` | Meaning |
|---|---|
| `no_cv` | (`/jobs/:id/match` only) the user has not uploaded a CV |
| `waiting_for_profile` | the CV is `pending` or `processing` |
| `profile_failed` | the CV could not be analysed, so there are no matches |
| `pending` | the profile is done, the matches are being computed |
| `ready` | the matches are computed; a job may still have no match (no extracted requirements) |

### GET /cvs/:id/matches

🔒 Query: `page`, `page_size` as for `GET /jobs`. Best score first; jobs without a score last.

```json
{
  "status": "ready",
  "data": [
    {
      "job": { "id": 3, "title": "DevOps Engineer", "company_name": "Arctic Cloud Oy", "location": "Espoo",
               "remote_type": "hybrid", "employment_type": "full_time", "url": "https://…",
               "published_at": "2026-12-04T08:00:00+00:00" },
      "score": 85.5,
      "note": null,
      "computed_at": "2026-12-07T10:20:00.000Z"
    }
  ],
  "pagination": { "page": 1, "page_size": 20, "total": 1, "total_pages": 1 }
}
```

### GET /jobs/:id/match

🔒 The user's **newest** CV against one job, for the job details page.

```json
{
  "status": "ready",
  "cv_id": 12,
  "match": {
    "score": 72,
    "note": null,
    "must_have": [{ "skill": ["Python"], "status": "matched", "matched_by": "Python", "score": 1 }],
    "nice_to_have": [{ "skill": ["Java"], "status": "missing", "matched_by": null, "score": 0.45 }],
    "languages": [{ "code": "en", "requirement": "required", "cv_level": "good" }],
    "computed_at": "2026-12-07T10:20:00.000Z"
  }
}
```

`match` is `null` until the match exists. `score` is `null` (with `note`) when the job ad has no
must-have skills. Skill `status`: `matched`, `partial` or `missing`; a missing **must-have** is
the important one to show. **404** if the job does not exist.

## Applications

Saved jobs (#24) and application tracking (#25) are one list: saving a job creates an
application with status `saved`, and the user moves it on from there. One per user and job,
addressed by the **job id**.

| `status` | |
|---|---|
| `saved` | saved for later (default) |
| `applied` | application sent |
| `interview` | invited to an interview |
| `offer` | got an offer |
| `rejected` | rejected |
| `no_answer` | no answer from the employer |

Application object:

```json
{
  "job_id": 3,
  "status": "applied",
  "note": "Sent CV and cover letter",
  "created_at": "2026-12-07T10:00:00.000Z",
  "updated_at": "2026-12-08T09:30:00.000Z",
  "job": { "id": 3, "title": "DevOps Engineer", "company_name": "Arctic Cloud Oy",
           "location": "Espoo", "url": "https://…", "is_active": true }
}
```

### GET /applications

🔒 Query: `status` (optional, one of the values above). **200** `{ "data": [ … ] }`, most
recently changed first. Applications for jobs that are no longer active stay in the list.

### GET /applications/:job_id

🔒 **200** the application, or **404** if the job is not saved. Use it to show the saved state on
the job details page.

### PUT /applications/:job_id

🔒 Body (JSON, all optional): `{ "status": "applied", "note": "…" }`.

- Empty body or no body: save the job (`saved`); saving again changes nothing.
- `status`: set the status; a new application can start with any status.
- `note`: at most 1000 characters; `null` or `""` clears it. Leaving `note` out keeps it.

**201** when the application was created, **200** when it was changed; the body is the
application. **400** `invalid_parameter` for a wrong `status` or `note`; **404** if the job
does not exist.

### DELETE /applications/:job_id

🔒 **204**, or **404** if the job is not saved.

## Value formats

- `id`, `salary_min`, `salary_max` are JSON numbers.
- Timestamps are ISO 8601 strings in UTC with milliseconds, e.g. `"2026-11-09T08:30:00.000Z"`.
- `skills` is always an array, possibly empty. Any other field except `id`, `title`, `url`, `source`, `scraped_at` may be `null`.
- `content_hash` and `raw_data` are never returned.

## Errors

Every error except `/health` uses the same body:

```json
{
  "error": {
    "code": "invalid_parameter",
    "message": "page_size must be an integer between 1 and 100",
    "details": { "parameter": "page_size" }
  }
}
```

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_parameter` | A query parameter or `id` is invalid; `details.parameter` names it |
| 400 | `bad_request` | The request itself is malformed, e.g. broken URL encoding |
| 400 | `bad_request` / `invalid_parameter` | Body is not a JSON object (endpoints that take JSON) |
| 401 | `unauthorized` | 🔒 endpoint without a valid session |
| 401 | `invalid_credentials` | Wrong nickname or password at login |
| 404 | `not_found` | Unknown job or CV `id`, or unknown route |
| 409 | `already_exists` | Nickname or email already registered |
| 413, 415, 422 | see [POST /cvs](#post-cvs) | Rejected CV upload |
| 503 | `service_unavailable` | The database is down, unreachable or misconfigured |
| 500 | `internal_error` | Any other error; details are only in the server log |

Error responses and server logs never contain CV text or passwords.

## CORS

Only origins listed in `CORS_ORIGIN` may call the API from a browser. Allowed methods: `GET`,
`POST`, `PUT`, `DELETE`; allowed request headers: `Content-Type`, `Authorization`.

## Configuration

Read from environment variables; locally from _.env_ in the repository root (see _.env.example_).

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | yes | — | PostgreSQL connection string |
| `PORT` | no | `3000` | Port the API listens on |
| `CORS_ORIGIN` | no | `http://localhost:5173` | Comma-separated list of allowed frontend origins |
