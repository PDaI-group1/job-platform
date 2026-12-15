# SkillMarket API

[Backend guide](Common.md) · [Jobs](#jobs) · [Accounts](#accounts) · [CVs](#cvs) · [Matches](#matches) · [Applications](#applications) · [Errors](#errors)

The local API runs at `http://localhost:3000`. For AWS, use the [deployed API address](infra.md#before-a-release). JSON fields use `snake_case`. A `204` response has no body, so skip JSON parsing for that response.

Public requests include health, jobs, catalogue totals, registration and login. For everything else, send `Authorization: Bearer <token>`. Use `Content-Type: application/json` for JSON bodies. CV uploads use a multipart form.

## Jobs

### GET /health

The API checks its database connection. A healthy response is `200` with `{"status":"ok"}`. If the check fails, you get `503` with `{"status":"error","database":"unreachable"}`. This endpoint uses its own error format.

### GET /jobs

To find active hybrid developer roles in Oulu, try this request.

```http
GET /jobs?q=developer&location=oulu&remote_type=hybrid&is_active=true&sort=company_name
```

Filters work together. Leave a filter out when the user selects “All”. Sending `employment_type=all` returns `400`. Empty values and unknown parameters are ignored. Send each supported parameter only once.

| Parameter | What it does |
| --- | --- |
| `q` | Searches the title, description, company and location. Up to 200 characters. |
| `location` | Matches part of a location. For example, `oulu` finds both “Oulu” and “Helsinki, Oulu”. Up to 100 characters. |
| `employment_type` | Accepts `full_time`, `part_time`, `internship`, `temporary` or `contract`. |
| `remote_type` | Accepts `onsite`, `hybrid` or `remote`. |
| `is_active` | Use `true` for active jobs or `false` for inactive ones. Omit it to see both. |
| `sort` | Defaults to `newest`. Use `company_name` for alphabetical order, then newest within each company. |
| `page` | Starts at 1. Maximum 100,000. |
| `page_size` | Defaults to 20. Accepts 1–100. |

Both text filters ignore case and treat `%` and `_` literally. Sorting puts missing dates or company names last for the relevant key. Company names sort without regard to case. A descending job ID breaks ties.

A successful search returns `200`. This example shows a shortened job object. See the [complete job](data-model.md#example-record) for all 22 fields.

```json
{
  "data": [
    { "id": 3, "title": "Junior Python Developer", "location": "Oulu" }
  ],
  "pagination": { "page": 1, "page_size": 20, "total": 1, "total_pages": 1 }
}
```

Show `pagination.total` next to the search box. The length of `data` only tells you how many jobs are on this page. A page beyond the last result returns `200` with an empty array.

### GET /jobs/:id

Pass the internal job ID. You receive the job object directly with `200`, including inactive jobs with `is_active: false`. An invalid ID returns `400` and a missing job returns `404`.

### GET /stats

This endpoint counts the whole catalogue. It ignores query parameters. For example, a `200` response might contain the following totals.

```json
{ "total": 150, "active": 132, "companies": 24 }
```

`total` includes inactive jobs. The company count ignores case, surrounding spaces and missing names. The current web app does not call this endpoint.

## Accounts

### POST /auth/register

Registration signs the user in immediately. Use a unique nickname and email. Both checks ignore case.

| Field | Rules |
| --- | --- |
| `nickname` | 3–30 characters. Use ASCII letters, digits, underscores, dots or hyphens. |
| `email` | A valid address up to 254 characters. |
| `password` | 8–128 characters. |

```json
{ "nickname": "maija_e", "email": "maija@example.com", "password": "<your-password>" }
```

The API returns `201` and a session that lasts 30 days. The example token below is shortened.

```json
{
  "user": {
    "id": 7,
    "nickname": "maija_e",
    "email": "maija@example.com",
    "created_at": "2026-12-07T10:00:00.000Z"
  },
  "token": "q2Xb…",
  "expires_at": "2027-01-06T10:00:00.000Z"
}
```

Look at `error.details.parameter` to highlight a field that failed validation (`400`) or a nickname or email already in use (`409`).

### POST /auth/login

Put the login value in **`nickname`**, even when the user enters an email address.

```json
{ "nickname": "maija@example.com", "password": "<your-password>" }
```

Success returns `200` with the same fields as registration. An incorrect login or password returns `401 invalid_credentials`.

### GET /auth/me

Call this when the page loads. A valid session returns `200` with the same `user` object as registration, without issuing a new token. On `401`, ask the user to sign in again.

### POST /auth/logout

Ends the session for the supplied token and returns `204`. Sessions on other devices stay active.

### DELETE /auth/me

Confirm deletion by sending `{"password":"<your-password>"}` with the session token in the header. A missing password returns `400`. An incorrect password returns `401 invalid_credentials`.

On `204` the account, sessions, CVs, profiles, matches and applications are gone. See [what deletion covers](privacy.md#deleting-your-data).

## CVs

### POST /cvs

Send one PDF up to **4 MB** as the only form field, `file`. In a browser, let `fetch` set the multipart boundary. This example assumes `file` is the PDF selected by the user and `token` is the current session token.

```js
const form = new FormData()
form.append("file", file)

const response = await fetch("http://localhost:3000/cvs", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}` },
  body: form
})
const result = await response.json()
```

A `201` means the API extracted the text and queued the CV. The worker builds the profile in the background. `text_length` counts characters after normalization.

```json
{
  "id": 12,
  "status": "pending",
  "text_length": 1834,
  "created_at": "2026-12-07T10:15:00.000Z"
}
```

If the upload fails validation, the API saves nothing.

| HTTP | Error code | What to change |
| --- | --- | --- |
| 400 | `invalid_parameter` | Send a single field named `file` with one PDF. |
| 413 | `file_too_large` | Use a smaller file. The limit in bytes is `details.max_bytes`. |
| 415 | `unsupported_file_type` | Export a PDF. The API checks the contents, so renaming a file won’t help. |
| 422 | `invalid_pdf` | Replace a damaged PDF or export it without password protection. |
| 422 | `cv_no_text` | Use a PDF with selectable text. An image-only scan has no text to extract. |
| 422 | `cv_text_too_long` | Shorten the CV to 30,000 characters or fewer. See `details.max_length`. The API never truncates the text. |

### GET /cvs

Returns `200` with the signed-in user’s CVs in `data`, newest first. Each item has the same fields as the detail response. After a reload, check whether the array has any entries before selecting the first one.

### GET /cvs/:id

The web app checks this endpoint every three seconds while the CV is `pending` or `processing`. Stop polling when it reaches `done` or `failed`, or when the CV has been deleted.

| Status | What the user can see |
| --- | --- |
| `pending` | The CV is waiting for a worker. |
| `processing` | The worker is building the profile. |
| `done` | The response includes the profile. Check [matches](#matches) separately. |
| `failed` | Show the message in `error`. |

Only `done` includes a non-null `profile`. Only `failed` includes a non-null `error`. Here’s a completed profile returned with `200`.

```json
{
  "id": 12,
  "status": "done",
  "profile": {
    "skills": [
      "Python",
      "PostgreSQL"
    ],
    "experience": [
      {
        "title": "Junior-ohjelmistokehittäjä",
        "years": 1
      }
    ],
    "education": [
      "Tietojenkäsittelytieteen kandidaatti"
    ],
    "languages": [
      {
        "code": "fi",
        "level": "native"
      }
    ],
    "skill_matches": [
      {
        "raw": "Python",
        "label": "Python",
        "score": 1
      }
    ]
  },
  "error": null,
  "text_length": 1834,
  "created_at": "2026-12-07T10:15:00.000Z",
  "updated_at": "2026-12-07T10:15:09.000Z"
}
```

### DELETE /cvs/:id

Returns `204` after removing the CV, its profile and its matches. A [late worker result](cv-processing.md#why-a-deleted-cv-stays-deleted) cannot recreate it. An invalid ID returns `400`. A missing CV and a CV owned by someone else both return `404`.

## Matches

Use the same session token as for CVs. The worker calculates matches and the API reads the results. Check `status` before displaying a score.

| Status | What to show |
| --- | --- |
| `no_cv` | Invite the user to upload a CV. Only the single-job endpoint returns this state. |
| `waiting_for_profile` | The worker still needs to finish the profile. |
| `profile_failed` | The profile could not be built. Show the CV error. |
| `pending` | The profile is ready and the first matching run is still outstanding. |
| `ready` | Show available results. A finished run can have zero matches. |

### GET /cvs/:id/matches

Use this for the ranked list for a **specific CV**. It accepts `page` and `page_size` just like [job search](#get-jobs). The list only includes active jobs, with the highest scores first and unscored jobs last.

```json
{
  "status": "ready",
  "data": [
    {
      "job": {
        "id": 3,
        "title": "Junior Python Developer",
        "company_name": "Pohjoistech Oy",
        "location": "Oulu",
        "remote_type": "hybrid",
        "employment_type": "full_time",
        "url": "https://example.com/jobs/12345",
        "published_at": "2026-11-09T08:30:00.000Z"
      },
      "score": 72,
      "note": null,
      "computed_at": "2026-12-07T10:20:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "page_size": 20,
    "total": 1,
    "total_pages": 1
  }
}
```

### GET /jobs/:id/match

Use this for a job details page. It always checks the **newest CV**, even while that CV is processing. If the user selects an older CV in the ranked list, check `cv_id` before comparing scores across pages. A missing job returns `404`.

```json
{
  "status": "ready",
  "cv_id": 12,
  "match": {
    "score": 72,
    "note": null,
    "must_have": [
      {
        "skill": [
          "Python"
        ],
        "status": "matched",
        "matched_by": "Python",
        "score": 1
      }
    ],
    "nice_to_have": [
      {
        "skill": [
          "Docker"
        ],
        "status": "missing",
        "matched_by": null,
        "score": 0.45
      }
    ],
    "languages": [
      {
        "code": "en",
        "requirement": "required",
        "cv_level": "good"
      }
    ],
    "computed_at": "2026-12-07T10:20:00.000Z"
  }
}
```

A missing result (`match: null`) means there’s no comparison to show. A comparison with `score: null` has no required skills to score against. Show its `note`. A numeric zero is a valid score. For each skill, use `matched`, `partial` or `missing` and distinguish required skills from optional ones.

## Applications

Saving a job and tracking an application share one record per user and job. Use the **job ID** in the URL. Saving a job does not send anything to the employer.

### PUT /applications/:job_id

Send an empty request body to save a job. If it’s already saved, the existing record stays as it is. To record that you applied, send a JSON body to the same URL.

```json
{ "status": "applied", "note": "Sent CV and cover letter" }
```

You can start with any of `saved`, `applied`, `interview`, `offer`, `rejected` or `no_answer`. Update either field independently. Omitting `note` keeps it. Use `null` or `""` to clear it. The limit is 1,000 characters.

A new record returns `201`. An existing one returns `200`. Both responses include the application. An invalid status or note returns `400 invalid_parameter`. A missing job returns `404`.

```json
{
  "job_id": 3,
  "status": "applied",
  "note": "Sent CV and cover letter",
  "created_at": "2026-12-07T10:00:00.000Z",
  "updated_at": "2026-12-08T09:30:00.000Z",
  "job": {
    "id": 3,
    "title": "Junior Python Developer",
    "company_name": "Pohjoistech Oy",
    "location": "Oulu",
    "url": "https://example.com/jobs/12345",
    "is_active": true
  }
}
```

### GET /applications

Returns `200` with applications in `data`, most recently updated first. Use `?status=applied` to filter. Jobs stay in this list after they close.

### GET /applications/:job_id

Returns one application with `200`. If the job hasn’t been saved, the API returns `404`. On a job page, that’s the normal state for a new visitor who has signed in.

### DELETE /applications/:job_id

Removes the entry and its note. Returns `204` on success or `404` if the entry doesn’t exist.

## Errors

Except for [the health check](#get-health), errors use this format.

```json
{
  "error": {
    "code": "invalid_parameter",
    "message": "page_size must be an integer between 1 and 100",
    "details": { "parameter": "page_size" }
  }
}
```

| HTTP | Code | What to check |
| --- | --- | --- |
| 400 | `bad_request` or `invalid_parameter` | Check URL encoding, IDs, query values and the JSON object. Use `details.parameter` when present. |
| 401 | `unauthorized` | Check the Bearer token and session expiry. |
| 401 | `invalid_credentials` | Check the login details or account deletion password. |
| 404 | `not_found` | Check the route, record ID and current account. |
| 409 | `already_exists` | Choose a different nickname or email. |
| 413, 415, 422 | [Upload errors](#post-cvs) | Check file size, PDF contents and extracted text. |
| 503 | `service_unavailable` | Check the database connection. |
| 500 | `internal_error` | Check the server logs for the underlying error. |

## Configuration

The API reads the repository’s root `.env` during local development.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Required PostgreSQL connection string. |
| `PORT` | Defaults to `3000`. |
| `CORS_ORIGIN` | Comma-separated browser origins. Defaults to `http://localhost:5173`. |

The browser may send `GET`, `POST`, `PUT` and `DELETE` with `Content-Type` and `Authorization` from allowed origins. For the frontend environment file, see [local setup](Common.md#connect-the-web-app).
