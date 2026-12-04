"""
Database helpers for the CV processing queue.

Each function executes a single SQL statement and commits immediately.
Returns True/count if a row was affected; False/0 if 0 rows matched (e.g. the
CV was deleted or a stale attempt arrived).  "0 rows updated" is not an error —
see docs/cv-processing.md.
"""

from __future__ import annotations

import logging

import psycopg

_log = logging.getLogger(__name__)


def claim_next(conn: psycopg.Connection) -> tuple[int, int, str] | None:
    """Claim the oldest pending CV for processing.

    Atomically moves one row from ``pending`` to ``processing``, incrementing
    ``attempts``.  ``FOR UPDATE SKIP LOCKED`` lets several workers run in
    parallel without claiming the same CV.

    Args:
        conn: Open psycopg connection.

    Returns:
        ``(id, attempt, text)`` of the claimed row, or ``None`` if the queue
        is empty.
    """
    row = conn.execute(
        """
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
        RETURNING id, attempts, text
        """,
    ).fetchone()
    conn.commit()
    return (row[0], row[1], row[2]) if row else None


def save_done(
    conn: psycopg.Connection,
    cv_id: int,
    attempt: int,
    profile_json: str,
    model: str,
) -> bool:
    """Write a successful profile to the database.

    The ``attempt`` guard ensures a stale result for a previous attempt (or a
    deleted row) is silently dropped.

    Args:
        conn: Open psycopg connection.
        cv_id: Row id returned by :func:`claim_next`.
        attempt: Attempt number returned by :func:`claim_next`.
        profile_json: ``CVProfile.model_dump(mode="json")`` serialised as JSON.
        model: Model identifier (e.g. ``matching.llm.MODEL``).

    Returns:
        ``True`` if the row was updated; ``False`` if it was deleted or the
        attempt is stale.
    """
    n = conn.execute(
        """
        UPDATE cvs
        SET profile_status = 'done',
            profile = %s::jsonb,
            profile_model = %s,
            profile_error = NULL,
            profile_updated_at = now()
        WHERE id = %s AND profile_status = 'processing' AND attempts = %s
        """,
        (profile_json, model, cv_id, attempt),
    ).rowcount
    conn.commit()
    return n > 0


def save_failed(
    conn: psycopg.Connection,
    cv_id: int,
    attempt: int,
    model: str,
    reason: str,
) -> bool:
    """Write a failure record to the database.

    Args:
        conn: Open psycopg connection.
        cv_id: Row id returned by :func:`claim_next`.
        attempt: Attempt number returned by :func:`claim_next`.
        model: Model identifier.
        reason: Short technical reason. Must not contain CV text.

    Returns:
        ``True`` if the row was updated; ``False`` if it was deleted or the
        attempt is stale.
    """
    n = conn.execute(
        """
        UPDATE cvs
        SET profile_status = 'failed',
            profile = NULL,
            profile_model = %s,
            profile_error = %s,
            profile_updated_at = now()
        WHERE id = %s AND profile_status = 'processing' AND attempts = %s
        """,
        (model, reason, cv_id, attempt),
    ).rowcount
    conn.commit()
    return n > 0


def release_for_retry(
    conn: psycopg.Connection,
    cv_id: int,
    attempt: int,
) -> bool:
    """Return a CV to the pending queue after a temporary error.

    Args:
        conn: Open psycopg connection.
        cv_id: Row id returned by :func:`claim_next`.
        attempt: Attempt number returned by :func:`claim_next`.

    Returns:
        ``True`` if the row was updated; ``False`` if the row was deleted.
    """
    n = conn.execute(
        """
        UPDATE cvs
        SET profile_status = 'pending',
            processing_started_at = NULL
        WHERE id = %s AND profile_status = 'processing' AND attempts = %s
        """,
        (cv_id, attempt),
    ).rowcount
    conn.commit()
    return n > 0


def reset_stuck(
    conn: psycopg.Connection,
    timeout: str,
    max_attempts: int,
) -> int:
    """Reset CVs that have been ``processing`` for too long.

    CVs with ``attempts < max_attempts`` are moved back to ``pending``.
    CVs that have exhausted their retries are marked ``failed`` with
    ``profile_error = 'timed out'``.

    Args:
        conn: Open psycopg connection.
        timeout: PostgreSQL interval string, e.g. ``'10 minutes'``.
        max_attempts: Maximum number of attempts before permanent failure.

    Returns:
        Number of rows reset.
    """
    n = conn.execute(
        """
        UPDATE cvs
        SET profile_status    = CASE WHEN attempts < %s THEN 'pending' ELSE 'failed' END,
            profile_error     = CASE WHEN attempts < %s THEN profile_error ELSE 'timed out' END,
            profile_updated_at = CASE WHEN attempts < %s THEN profile_updated_at ELSE now() END
        WHERE profile_status = 'processing'
          AND processing_started_at < now() - %s::interval
        """,
        (max_attempts, max_attempts, max_attempts, timeout),
    ).rowcount
    conn.commit()
    return n
