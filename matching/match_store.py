"""
Database helpers for reading and writing CV-to-job matches.

The model column in cv_job_matches records the sentence-transformer model
used for the comparison (EMBEDDING_MODEL from matching.embeddings).
"""

from __future__ import annotations

import json
import logging

import psycopg

from matching.cv_schemas import CVProfile
from matching.embeddings import EMBEDDING_MODEL
from matching.match import match_cv_to_job
from matching.schemas import JobRequirements

_log = logging.getLogger(__name__)

_UPSERT_SQL = """
    INSERT INTO cv_job_matches (cv_id, job_id, score, result, model)
    VALUES (%s, %s, %s, %s::jsonb, %s)
    ON CONFLICT (cv_id, job_id) DO UPDATE
        SET score = EXCLUDED.score,
            result = EXCLUDED.result,
            model = EXCLUDED.model,
            computed_at = now()
"""


def _upsert_matches(conn: psycopg.Connection, match_rows: list[tuple]) -> None:
    with conn.cursor() as cur:
        cur.executemany(_UPSERT_SQL, match_rows)


def load_job_requirements(conn: psycopg.Connection) -> list[tuple[int, JobRequirements]]:
    """Return (job_id, requirements) for all active jobs with done requirements."""
    rows = conn.execute(
        """
        SELECT jr.job_id, jr.requirements
        FROM job_requirements jr
        JOIN jobs j ON j.id = jr.job_id
        WHERE j.is_active AND jr.status = 'done'
        ORDER BY jr.job_id
        """
    ).fetchall()
    result = []
    for job_id, req_data in rows:
        try:
            result.append((job_id, JobRequirements.model_validate(req_data)))
        except Exception as exc:  # noqa: BLE001
            _log.warning("job %d: invalid requirements, skipping (%s)", job_id, type(exc).__name__)
    return result


def save_matches_for_cv(
    conn: psycopg.Connection,
    cv_id: int,
    profile: CVProfile,
    jobs: list[tuple[int, JobRequirements]],
) -> bool:
    """Compute and store match results for one CV against all supplied jobs.

    Writes all rows in one transaction and sets cvs.matches_updated_at.

    Returns:
        True  — matches written (or no jobs); matches_updated_at set.
        False — CV was deleted (FK 23503); results dropped.
    """
    match_rows = []
    for job_id, req in jobs:
        mr = match_cv_to_job(profile, req)
        match_rows.append(
            (cv_id, job_id, mr.score, json.dumps(mr.model_dump(mode="json")), EMBEDDING_MODEL)
        )
    try:
        if match_rows:
            _upsert_matches(conn, match_rows)
        conn.execute(
            "UPDATE cvs SET matches_updated_at = now() WHERE id = %s",
            (cv_id,),
        )
        conn.commit()
        return True
    except psycopg.errors.ForeignKeyViolation:
        conn.rollback()
        return False
    except Exception:
        conn.rollback()
        raise


def save_match_for_job(
    conn: psycopg.Connection,
    job_id: int,
    requirements: JobRequirements,
    cvs: list[tuple[int, CVProfile]],
) -> int:
    """Compute and store match results for one job against all supplied CVs.

    Does NOT update cvs.matches_updated_at (that is the CV-centric signal).

    Returns:
        Number of rows written.
    """
    match_rows = []
    for cv_id, profile in cvs:
        mr = match_cv_to_job(profile, requirements)
        match_rows.append(
            (cv_id, job_id, mr.score, json.dumps(mr.model_dump(mode="json")), EMBEDDING_MODEL)
        )
    if not match_rows:
        return 0
    try:
        _upsert_matches(conn, match_rows)
        conn.commit()
        return len(match_rows)
    except Exception:
        conn.rollback()
        raise


def load_done_cvs(conn: psycopg.Connection) -> list[tuple[int, CVProfile]]:
    """Return (cv_id, profile) for all CVs with profile_status='done'."""
    rows = conn.execute(
        "SELECT id, profile FROM cvs WHERE profile_status = 'done' ORDER BY id"
    ).fetchall()
    result = []
    for cv_id, profile_data in rows:
        try:
            result.append((cv_id, CVProfile.model_validate(profile_data)))
        except Exception as exc:  # noqa: BLE001
            _log.warning("CV %d: invalid profile, skipping (%s)", cv_id, type(exc).__name__)
    return result
