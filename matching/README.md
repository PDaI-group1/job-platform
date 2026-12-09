# matching/

LLM-based extraction of structured requirements from job ads and CV skills profiles.

## Setup

```bash
pip install -r matching/requirements.txt
```

Add your Gemini API key to `.env`:

```
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
```

`GEMINI_MODEL` is optional — defaults to `gemini-3.5-flash-lite`.

## Tests

```bash
python -m pytest matching/tests/
```

No API key or embedding model required.

---

## Job ad extraction

### Usage

```bash
python -m matching.extract matching/test_ads/001_greenhouse_ai_architect.txt
```

### Run the full test suite

```bash
python -m matching.run_tests
```

Saves results incrementally to `matching/test_results.json` — safe to re-run after failures or quota exhaustion. Free tier limits: 20 requests/day, 5 requests/minute. The test runner adds a 13-second delay between requests and retries up to 3 times on network errors or server overload.

### Output schema

```json
{
  "must_have_skills": [["Python"], ["Terraform", "Bicep"], ["CI/CD"]],
  "nice_to_have_skills": [["Java", "Kotlin"]],
  "seniority": "senior",
  "required_languages": [
    {"code": "fi", "requirement": "required"},
    {"code": "en", "requirement": "advantage"}
  ]
}
```

Each skill entry is a list of acceptable alternatives for one requirement.
`seniority` is one of `junior / mid / senior / lead / intern`, or `null` if not stated.

## Test results

Tested on 10 real Finnish job ads from Greenhouse, Lever, and Teamtailor ATS feeds.

| Ad | Source | Seniority | Must-have | Nice-to-have | Languages |
|----|--------|-----------|-----------|--------------|-----------|
| 001 AI Architect | Greenhouse | senior | 8 | 2 | fi (required), en (required) |
| 002 Cloud Engineer AWS/Azure | Greenhouse | senior | 4 | 1 | fi (required), en (required) |
| 003 AI Full-Stack Developer | Greenhouse | senior | 2 | 4 | en (required), fi (advantage) |
| 004 Principal Engineer Platform | Greenhouse | senior | 0 | 1 | — |
| 005 Senior ML Biosignal Scientist | Greenhouse | senior | 3 | 1 | — |
| 006 Internal Communications (trainee) | Greenhouse | intern | 0 | 2 | — |
| 007 Engineering Manager Chat | Greenhouse | senior | 4 | 3 | — |
| 008 Senior Design Verification Engineer | Lever | senior | 9 | 1 | — |
| 009 Member of Technical Staff Data Science | Lever | senior | 2 | 1 | — |
| 010 Senior Cloud DevOps Engineer | Teamtailor | senior | 3 | 2 | en (required), fi (advantage) |

**10/10 ads processed successfully.**

> Must-have and nice-to-have counts are requirements (groups of alternatives), not individual skill names. Lower counts than the previous schema are expected — e.g. `[NumPy, SciPy, pandas, scikit-learn]` counts as one requirement.

### Observations

- **Seniority looked correct on inspection** (not measured against labels). `intern` is now a valid value — the trainee ad maps to it.
- **Finnish ads work correctly** — the prompt asks for English skill names, so Finnish ads produce normalised labels suitable for cross-ad matching.
- **Language detection is conservative** — only languages explicitly stated in the ad are returned. Languages are ISO 639-1 codes with a `required` / `advantage` distinction.
- **Skill granularity reflects the source ad** — a detailed ML role lists many tool-level skills; an engineering manager role lists high-level competencies. Both are correct extractions.
- **Ads without must-have skills return `score: null`** — ads 004 (Principal Engineer Platform) and 006 (Internal Communications trainee) require seniority, experience, or communication skills rather than named tools; the LLM correctly returns `must_have_skills: []`, which yields `score: null` with note `"not enough requirements extracted"`. These show as `-` in the score matrix.

---

## CV extraction

### Entry point for the worker

```python
from matching.cv_extract import build_cv_profile

profile = build_cv_profile(cv_text)   # str, max 30 000 characters
data = profile.model_dump(mode="json")  # ready for JSONB storage
```

`build_cv_profile` validates input, redacts emails and phone numbers, calls Gemini, and fills `skill_matches` via embedding-based normalisation. It raises `ValueError` for empty or oversized input.

### Run manually

```bash
python -m matching.cv_extract matching/test_cvs/001_junior_developer_fi.txt
```

### Run the full test suite

```bash
python -m matching.run_cv_tests
```

Saves results incrementally to `matching/cv_test_results.json`.

### Output schema

```json
{
  "skills": ["Python", "React", "Docker"],
  "skill_matches": [
    {"raw": "Python",    "label": "Python",  "score": 1.0},
    {"raw": "React",     "label": "React",   "score": 1.0},
    {"raw": "FreeRTOS",  "label": null,      "score": 0.34}
  ],
  "experience": [
    {"title": "Senior Software Engineer", "years": 3.0},
    {"title": "Intern",                   "years": 0.25}
  ],
  "education": ["M.Sc. in Computer Science"],
  "languages": [
    {"code": "fi", "level": "native"},
    {"code": "en", "level": "fluent"},
    {"code": "sv", "level": "basic"}
  ]
}
```

`label` is the matched label from `matching/data/skills_list.txt`; `null` means no match above the 0.75 cosine similarity threshold — the raw skill is kept so no information is lost.

`level` is one of `native / fluent / good / basic`, or `null` if not stated in the CV.

---

## Job requirements

Extracts structured requirements from job ad descriptions and stores them in
`job_requirements` (migration 003). Run once — or on a schedule — to keep
requirements up to date.

### Run

```bash
python -m matching.enrich_jobs
python -m matching.enrich_jobs --limit 5          # process at most 5 jobs
python -m matching.enrich_jobs --dry-run          # list jobs without calling Gemini
```

Jobs are picked when they have no requirements row, their `content_hash` has
changed since the last extraction (job ad text updated), or a previous
extraction failed and was attempted fewer than 3 times.  Text is truncated to
20 000 characters before being sent to Gemini.  A 13-second delay is added
between requests to stay within the free-tier rate limit.

After a successful extraction the script immediately re-matches all done CVs
against the new job via `save_match_for_job`.

### Configuration

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | yes | — | PostgreSQL connection string |
| `GEMINI_API_KEY` | yes | — | Gemini API key |
| `GEMINI_MODEL` | no | `gemini-3.5-flash-lite` | Model to use |
| `ENRICH_MAX_REQUESTS` | no | `15` | Gemini requests per run (free tier: 20/day shared with CV worker) |

---

## CV worker

Polls the database for pending CVs and builds their skills profiles.

### Run

```bash
python -m matching.worker
```

Options:

| Flag | Default | Description |
|------|---------|-------------|
| `--once` | — | Process at most one CV and exit (useful for testing or scheduled runs) |
| `--poll-interval SECONDS` | `5` | Seconds to wait when the queue is empty |

### Configuration

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | yes | — | PostgreSQL connection string |
| `GEMINI_API_KEY` | yes | — | Gemini API key |
| `GEMINI_MODEL` | no | `gemini-3.5-flash-lite` | Model to use |
| `WORKER_MAX_REQUESTS_PER_DAY` | no | `15` | Daily Gemini request cap (the free tier allows 20/day, shared with job ad extraction) |

### Behaviour

1. On startup: resets any CVs stuck in `processing` for more than 10 minutes — back to `pending` if attempts < 3, otherwise `failed`.
2. Claims the oldest `pending` CV (`FOR UPDATE SKIP LOCKED`, safe to run multiple workers in parallel).
3. Calls `build_cv_profile(text)` — redacts contacts, calls Gemini, normalises skills.
4. Writes the result back to the `cvs` table.

**Error handling:**

- `ValueError` (empty or oversized CV text): permanent failure, no retry.
- Gemini server errors (5xx), rate limits (429), or transport errors: CV released back to `pending`, exponential backoff (30 s → 60 s → max 5 min). After 3 attempts: permanent failure.
- Any other exception: permanent failure — only the exception class name is saved, never CV text.

If a CV is deleted while being processed, the result is silently dropped. The worker never inserts rows.

### CV-to-job matches

After saving a CV profile (`done`), the worker immediately matches it against
every active job that has extracted requirements, writing results to
`cv_job_matches` and setting `cvs.matches_updated_at`.

If the worker is restarted or a CV was processed before job requirements were
available, `_match_pending_cv` picks it up: at the start of each polling loop
the worker checks for one `done` CV with `matches_updated_at IS NULL` and
runs matching for it.

If a job's requirements change (new extraction via `enrich_jobs`), running
`enrich_jobs` again triggers `save_match_for_job` to re-match all done CVs
against the updated job.

Matching uses no Gemini quota — only local `all-MiniLM-L6-v2` embeddings.

### Skill matching results

Tested on 5 fictional CVs covering junior dev, senior data scientist, DevOps, full-stack, and embedded engineer profiles.

**Before expanding the skills list:** 45/86 skills matched (100 entries, all matches exact at score 1.0; unmatched scored 0.25–0.59, one AWS variant at 0.74).

**After adding tools from the test CVs:** 79/86 matched.

> **Note:** The 79/86 figure is not representative. The skills list (`matching/data/skills_list.txt`) was expanded by reviewing the same CVs used for testing, so the number overstates real-world coverage.

---

## Matching

### Entry point

```python
from matching.match import match_cv_to_job

result = match_cv_to_job(profile, requirements)
# profile: CVProfile from build_cv_profile()
# requirements: JobRequirements from extract_requirements()
```

### Output schema

```json
{
  "score": 85,
  "note": null,
  "must_have": [
    {"skill": ["Python"],              "status": "matched", "matched_by": "Python",  "score": 1.0},
    {"skill": ["Terraform", "Bicep"],  "status": "partial", "matched_by": "Ansible", "score": 0.61},
    {"skill": ["COBOL"],               "status": "missing", "matched_by": null,       "score": 0.12}
  ],
  "nice_to_have": [
    {"skill": ["Java", "Kotlin"], "status": "matched", "matched_by": "Java", "score": 1.0}
  ],
  "languages": [
    {"code": "fi", "requirement": "required",  "cv_level": "native"},
    {"code": "en", "requirement": "advantage", "cv_level": "fluent"}
  ]
}
```

`score` is 0–100, based on skills only (languages are reported separately and do not affect the score).
`score` is `null` (and `note` is `"not enough requirements extracted"`) when `must_have_skills` is empty — the job ad did not yield extractable tool/skill requirements (e.g. a role defined by experience rather than named technologies).

**Scoring:** must-haves 80 %, nice-to-haves 20 %. If there are no nice-to-haves, score is based on must-haves alone. `matched` = 1 point, `partial` = 0.5, `missing` = 0.

**Matching pipeline:**

1. **Alias expansion** — both CV skills and job alternatives are normalised before exact matching: `aws` → `amazon web services`, `gcp` → `google cloud platform`, `azure` → `microsoft azure`, `k8s` → `kubernetes`, `js` → `javascript`, `ts` → `typescript`, `postgres` → `postgresql`. Trailing parenthetical qualifiers are also stripped (`"Amazon Web Services (S3, EC2)"` → `"Amazon Web Services"`).
2. **Exact match** — case-insensitive, on CV label (preferred) then raw string.
3. **Embedding match** — `all-MiniLM-L6-v2` cosine similarity for skills that didn't match exactly. A requirement is satisfied if **any** of its alternatives matches. Thresholds: `matched` ≥ 0.75, `partial` ≥ 0.60.

### Run the full matrix

Matches all CVs in `cv_test_results.json` against all ads in `test_results.json` (5 × 10 = 50 pairs):

```bash
python -m matching.run_match_tests
```

Saves results to `matching/match_results.json` and prints a score table.

### Score matrix (5 CVs × 10 ads)

`-` = score is `null` (no must-have skills extracted from the ad).

```
CV                                   001_gr 002_gr 003_gr 004_gr 005_gr 006_gr 007_gr 008_le 009_le 010_te
001_junior_developer_fi                10.0    0.0   40.0      -   13.0      -    0.0    0.0   40.0   27.0
002_senior_data_scientist_en           20.0   20.0   45.0      -   53.0      -    7.0    0.0  100.0   53.0
003_devops_engineer_en                 25.0   60.0   45.0      -   13.0      -   13.0    0.0   60.0   95.0
004_fullstack_developer_mixed          10.0    0.0   40.0      -    0.0      -    0.0    0.0   60.0   53.0
005_embedded_engineer_en               10.0    0.0   40.0      -   13.0      -    0.0    9.0   40.0   27.0
```

Ads 004 (Principal Engineer Platform) and 006 (Internal Communications trainee) have no must-have skill requirements — experience- and communication-based roles that the LLM correctly returns with `must_have_skills: []`.

Notable results: DevOps CV scores 95 against the Senior Cloud DevOps ad (010) and 60 against Cloud Engineer AWS/Azure (002). Data Scientist CV scores 100 against the Data Science ad (009). Junior and embedded CVs score low across the board, as expected.

### Threshold reasoning

`PARTIAL_THRESHOLD` was raised from 0.50 to 0.60 based on the 50-pair run:

| Pair | Similarity | Verdict |
|------|-----------|---------|
| IaC ~ I2C | 0.54 | false partial at 0.50 → correctly missing at 0.60 |
| Java ~ C++ | 0.51 | false partial at 0.50 → correctly missing at 0.60 |
| GitHub Copilot ~ Git | 0.57 | false partial at 0.50 → correctly missing at 0.60 |
| AWS SageMaker ~ Amazon Web Services | 0.67 | true near-miss — partial at both thresholds |
| Azure OpenAI ~ Microsoft Azure | 0.75 | true near-miss — matched at both thresholds |

The threshold is still provisional and will be validated against the labelled evaluation set (#22).

### Embedding cache (pgvector)

Embeddings are cached in the `skill_embeddings` PostgreSQL table (requires migration 004 and the `pgvector` extension). Each unique skill text is encoded once per model and reused on subsequent calls, keeping latency low for repeated runs.

Apply the migration:

```bash
docker compose exec db psql -U jobplatform-admin -d jobplatform-db -f /migrations/004_skill_embeddings.sql
```

On a fresh Docker volume the migration is applied automatically by `docker/init-db.sh`.

If `DATABASE_URL` is not set or the table is unavailable, `embed()` falls back to an in-memory dict with a one-time warning — matching always works, DB cache is optional.

### Limitations

- **Scores are not calibrated.** The 0–100 scale is relative within a single run; a score of 60 from one ad is not directly comparable to 60 from another ad with a different number of requirements.
- **Thresholds are provisional** (`PARTIAL_THRESHOLD = 0.60`, `MATCH_THRESHOLD = 0.75`). Will be tuned against labelled pairs in #22.
- **Alias table is small.** Only 7 abbreviations are covered. Domain-specific shorthands (e.g. `tf` for Terraform, `k8` for Kubernetes) are not yet handled and fall through to embedding match.
- **Languages are not scored.** Language requirements appear in the output but do not affect the numeric score. A CV missing a required Finnish language will still show a high score if skills match.
- **No seniority scoring.** Seniority is extracted from the ad but not compared against CV experience.
