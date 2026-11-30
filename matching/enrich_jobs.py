from __future__ import annotations

import argparse
import logging
import os
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass

import psycopg

from matching.schemas import JobRequirements

log = logging.getLogger("matching.enrich_jobs")

MAX_INPUT_CHARS = 20_000
MAX_RETRIES = 3

PENDING_SQL = """
SELECT j.id, j.title, j.description, j.content_hash
FROM jobs j
LEFT JOIN job_requirements r ON r.job_id = j.id
WHERE j.is_active
  AND j.description IS NOT NULL
  AND (r.job_id IS NULL OR r.source_hash IS DISTINCT FROM j.content_hash)
ORDER BY j.published_at DESC NULLS LAST, j.id DESC
LIMIT %s
"""

UPSERT_SQL = """
INSERT INTO job_requirements
    (job_id, must_have_skills, nice_to_have_skills, seniority, required_languages, model, source_hash, extracted_at)
VALUES (%s, %s, %s, %s, %s, %s, %s, now())
ON CONFLICT (job_id) DO UPDATE SET
    must_have_skills = EXCLUDED.must_have_skills,
    nice_to_have_skills = EXCLUDED.nice_to_have_skills,
    seniority = EXCLUDED.seniority,
    required_languages = EXCLUDED.required_languages,
    model = EXCLUDED.model,
    source_hash = EXCLUDED.source_hash,
    extracted_at = now()
"""


class QuotaExhausted(Exception):
    """The LLM provider refuses more requests today."""


@dataclass
class Stats:
    pending: int = 0
    extracted: int = 0
    failed: int = 0
    quota_exhausted: bool = False


def job_text(title: str, description: str) -> str:
    return f"{title}\n\n{description}"[:MAX_INPUT_CHARS]


def extract_with_retries(extract: Callable[[str], JobRequirements], text: str, retry_delay: float) -> JobRequirements:
    import httpx
    from google.genai import errors as genai_errors

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            return extract(text)
        except genai_errors.ClientError as exc:
            if getattr(exc, "code", None) == 429:
                raise QuotaExhausted(str(exc)) from exc
            raise
        except (genai_errors.ServerError, httpx.RequestError) as exc:
            if attempt == MAX_RETRIES:
                raise
            log.warning("attempt %d failed (%s), retrying in %.0fs", attempt, type(exc).__name__, retry_delay)
            time.sleep(retry_delay)
    raise AssertionError("unreachable")


def run(
    conn: psycopg.Connection,
    extract: Callable[[str], JobRequirements],
    model: str,
    limit: int,
    delay: float,
    dry_run: bool = False,
    retry_delay: float = 30,
) -> Stats:
    stats = Stats()
    with conn.cursor() as cur:
        cur.execute(PENDING_SQL, (limit,))
        pending = cur.fetchall()
    conn.commit()
    stats.pending = len(pending)
    log.info("%d jobs to process", stats.pending)

    for i, (job_id, title, description, content_hash) in enumerate(pending):
        if i and delay:
            time.sleep(delay)
        try:
            req = extract_with_retries(extract, job_text(title, description), retry_delay)
        except QuotaExhausted:
            stats.quota_exhausted = True
            log.warning("LLM quota exhausted after %d jobs, the rest waits for the next run", stats.extracted)
            break
        except Exception as exc:
            stats.failed += 1
            log.error("job %s failed: %s: %s", job_id, type(exc).__name__, exc)
            continue

        log.info("job %s: %s, %d must-have, %d nice-to-have", job_id, req.seniority,
                 len(req.must_have_skills), len(req.nice_to_have_skills))
        if not dry_run:
            with conn.cursor() as cur:
                cur.execute(UPSERT_SQL, (job_id, req.must_have_skills, req.nice_to_have_skills, req.seniority, req.required_languages, model, content_hash))
            conn.commit()
        stats.extracted += 1

    log.info("done: %s", stats)
    return stats


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract requirements for jobs in the database")
    parser.add_argument("--limit", type=int, default=15, help="max jobs per run")
    parser.add_argument("--delay", type=float, default=13.0, help="seconds between LLM requests")
    parser.add_argument("--dry-run", action="store_true", help="call the LLM but do not save")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        log.error("DATABASE_URL is not set")
        return 1

    from matching.extract import extract_requirements
    from matching.llm import MODEL

    with psycopg.connect(dsn, connect_timeout=10) as conn:
        stats = run(conn, extract_requirements, MODEL, args.limit, args.delay, args.dry_run)
    return 1 if stats.failed and not stats.extracted else 0


if __name__ == "__main__":
    sys.exit(main())
