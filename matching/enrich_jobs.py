"""
One-shot job requirements extractor.

Picks active jobs with no requirements row, stale source_hash, or retryable
failure (< 3 attempts), extracts requirements with Gemini, and writes results
to job_requirements.  After a successful extraction all done CVs are
re-matched via match_store.save_match_for_job.

Usage:
    python -m matching.enrich_jobs [--limit N] [--dry-run]

Configuration via environment variables:
    DATABASE_URL         — required
    GEMINI_API_KEY       — required (read by matching.llm)
    GEMINI_MODEL         — optional (read by matching.llm)
    ENRICH_MAX_REQUESTS  — Gemini request cap per run, default 15
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time

import psycopg

from matching.extract import extract_requirements
from matching.llm import MODEL
from matching.match_store import load_done_cvs, save_match_for_job
from matching.schemas import JobRequirements

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
_log = logging.getLogger(__name__)

_MAX_TEXT_CHARS = 20_000
_REQUEST_DELAY = 13.0  # seconds between Gemini calls (free-tier pacing)


class _QuotaError(Exception):
    """Raised when Gemini quota is exhausted; stops the run without writing a failed row."""


def _is_quota_error(exc: Exception) -> bool:
    """True when exc is a Gemini 429 ClientError."""
    try:
        from google.genai import errors as _genai_errors  # noqa: PLC0415

        if isinstance(exc, _genai_errors.ClientError):
            code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
            return code == 429
    except ImportError:
        pass
    return False


def _jobs_to_enrich(
    conn: psycopg.Connection, limit: int
) -> list[tuple[int, str, str, str | None, int]]:
    """Return (job_id, title, description, content_hash, existing_attempts) for jobs needing enrichment.

    existing_attempts is reset to 0 when source_hash differs from content_hash
    (the job ad text changed and we treat extraction as a fresh start).
    """
    rows = conn.execute(
        """
        SELECT j.id, j.title, j.description, j.content_hash,
            CASE
                WHEN jr.job_id IS NULL THEN 0
                WHEN jr.source_hash IS DISTINCT FROM j.content_hash THEN 0
                ELSE jr.attempts
            END AS existing_attempts
        FROM jobs j
        LEFT JOIN job_requirements jr ON jr.job_id = j.id
        WHERE j.is_active
          AND j.description IS NOT NULL
          AND (
              jr.job_id IS NULL
              OR (jr.source_hash IS DISTINCT FROM j.content_hash)
              OR (jr.status = 'failed' AND jr.attempts < 3)
          )
        ORDER BY j.created_at DESC
        LIMIT %s
        """,
        (limit,),
    ).fetchall()
    return [(row[0], row[1], row[2], row[3], row[4]) for row in rows]


def _upsert_done(
    conn: psycopg.Connection,
    job_id: int,
    req_json: str,
    source_hash: str | None,
    attempts: int,
) -> None:
    conn.execute(
        """
        INSERT INTO job_requirements
            (job_id, requirements, status, model, source_hash, attempts, extracted_at)
        VALUES (%s, %s::jsonb, 'done', %s, %s, %s, now())
        ON CONFLICT (job_id) DO UPDATE
            SET requirements = EXCLUDED.requirements,
                status = 'done',
                error = NULL,
                model = EXCLUDED.model,
                source_hash = EXCLUDED.source_hash,
                attempts = EXCLUDED.attempts,
                extracted_at = now()
        """,
        (job_id, req_json, MODEL, source_hash, attempts),
    )
    conn.commit()


def _upsert_failed(
    conn: psycopg.Connection,
    job_id: int,
    error: str,
    source_hash: str | None,
    attempts: int,
) -> None:
    conn.execute(
        """
        INSERT INTO job_requirements
            (job_id, requirements, status, error, model, source_hash, attempts)
        VALUES (%s, NULL, 'failed', %s, %s, %s, %s)
        ON CONFLICT (job_id) DO UPDATE
            SET status = 'failed',
                error = EXCLUDED.error,
                model = EXCLUDED.model,
                source_hash = EXCLUDED.source_hash,
                attempts = EXCLUDED.attempts
        """,
        (job_id, error, MODEL, source_hash, attempts),
    )
    conn.commit()


def _enrich_one(
    conn: psycopg.Connection,
    job_id: int,
    title: str,
    description: str,
    content_hash: str | None,
    existing_attempts: int,
) -> JobRequirements | None:
    """Extract requirements for one job.

    Returns the JobRequirements on success, None on failure.
    Raises _QuotaError when Gemini returns 429 (caller should stop the run).
    """
    text = f"{title}\n\n{description}"[:_MAX_TEXT_CHARS]
    new_attempts = existing_attempts + 1
    try:
        req = extract_requirements(text)
        req_json = json.dumps(req.model_dump(mode="json"))
        _upsert_done(conn, job_id, req_json, content_hash, new_attempts)
        _log.info("job %d: done (attempt %d)", job_id, new_attempts)
        return req
    except Exception as exc:  # noqa: BLE001
        if _is_quota_error(exc):
            raise _QuotaError() from exc
        conn.rollback()
        error = type(exc).__name__
        _upsert_failed(conn, job_id, error, content_hash, new_attempts)
        _log.warning("job %d: failed (%s, attempt %d)", job_id, error, new_attempts)
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract job requirements and re-match CVs")
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        metavar="N",
        help="Max jobs to process (default: ENRICH_MAX_REQUESTS)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="List jobs without calling Gemini",
    )
    args = parser.parse_args()

    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL is not set; cannot start enrich_jobs")

    max_requests = int(os.environ.get("ENRICH_MAX_REQUESTS", "15"))
    limit = args.limit if args.limit is not None else max_requests

    with psycopg.connect(db_url) as conn:
        jobs = _jobs_to_enrich(conn, limit)
        _log.info("Jobs to enrich: %d (limit %d)", len(jobs), limit)

        if args.dry_run:
            for job_id, title, _description, content_hash, attempts in jobs:
                _log.info(
                    "  job %d  %s  content_hash=%s  existing_attempts=%d",
                    job_id,
                    title,
                    content_hash,
                    attempts,
                )
            return

        # Load done CVs once; they don't change while enrich_jobs runs.
        cvs = load_done_cvs(conn)
        _log.info("Done CVs available for re-matching: %d", len(cvs))

        n_done = 0
        n_failed = 0
        for i, (job_id, title, description, content_hash, existing_attempts) in enumerate(jobs):
            if i > 0:
                time.sleep(_REQUEST_DELAY)
            try:
                req = _enrich_one(conn, job_id, title, description, content_hash, existing_attempts)
            except _QuotaError:
                _log.warning("quota reached, stopping")
                break
            if req is not None:
                n_done += 1
                try:
                    n_matched = save_match_for_job(conn, job_id, req, cvs)
                    _log.info("job %d: re-matched %d CVs", job_id, n_matched)
                except Exception as exc:  # noqa: BLE001
                    conn.rollback()
                    _log.warning("job %d: re-match failed (%s)", job_id, type(exc).__name__)
            else:
                n_failed += 1

        _log.info(
            "Summary: %d done, %d failed out of %d jobs", n_done, n_failed, len(jobs)
        )


if __name__ == "__main__":
    main()
