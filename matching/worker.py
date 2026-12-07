"""
CV profile worker.

Polls the database for pending CVs and builds their skills profiles using
``matching.cv_extract.build_cv_profile``.

Usage:
    python -m matching.worker [--once] [--poll-interval SECONDS]

Configuration via environment variables:
    DATABASE_URL                 — required
    GEMINI_API_KEY               — required (read by matching.llm)
    GEMINI_MODEL                 — optional (read by matching.llm)
    WORKER_MAX_REQUESTS_PER_DAY  — daily Gemini request cap, default 15
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import sys
import time
from datetime import date, datetime, timezone

import psycopg
from pydantic import ValidationError as _PydanticValidationError

from matching.cv_extract import build_cv_profile
from matching.cv_queue import (
    claim_next,
    release_for_retry,
    reset_stuck,
    save_done,
    save_failed,
)
from matching.cv_schemas import CVProfile
from matching.llm import MODEL
from matching.match_store import load_job_requirements, save_matches_for_cv

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
_log = logging.getLogger(__name__)

_RESET_STUCK_TIMEOUT = "10 minutes"
_RESET_STUCK_MAX_ATTEMPTS = 3
_MAX_ATTEMPTS = 3
_BACKOFF_INITIAL = 30   # seconds
_BACKOFF_MAX = 300      # 5 minutes

_stop = False  # Set by SIGINT; checked between CVs.


def _sigint_handler(signum: int, frame: object) -> None:  # noqa: ARG001
    global _stop
    _stop = True
    _log.info("Shutdown requested; finishing current CV then stopping...")


def _is_temporary(exc: Exception) -> bool:
    """True for transient errors that may resolve on retry (5xx, 429, network)."""
    try:
        from google.genai import errors as genai_errors

        if isinstance(exc, genai_errors.APIError):
            code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
            return code is not None and (code == 429 or code >= 500)
    except ImportError:
        pass
    try:
        import httpx

        if isinstance(exc, httpx.TransportError):
            return True
    except ImportError:
        pass
    return False


class _DailyCap:
    """In-memory daily Gemini request counter, reset at UTC midnight."""

    def __init__(self, max_requests: int) -> None:
        self._max = max_requests
        self._day: date | None = None
        self._count = 0
        self._cap_logged = False

    def available(self) -> bool:
        """True if the daily cap has not been reached."""
        today = datetime.now(timezone.utc).date()
        if today != self._day:
            self._day = today
            self._count = 0
            self._cap_logged = False
        if self._count >= self._max:
            if not self._cap_logged:
                _log.warning(
                    "Daily cap of %d reached; waiting for next UTC day", self._max
                )
                self._cap_logged = True
            return False
        return True

    def use(self) -> None:
        self._count += 1


def _run_matching(conn: psycopg.Connection, cv_id: int, profile: CVProfile) -> bool:
    """Compute and store matches for one freshly-processed CV. Never raises.

    Returns True on success (or CV deleted), False if an exception was caught.
    """
    try:
        t0 = time.monotonic()
        jobs = load_job_requirements(conn)
        saved = save_matches_for_cv(conn, cv_id, profile, jobs)
        elapsed = int((time.monotonic() - t0) * 1000)
        if saved:
            _log.info("CV %d: matched against %d jobs (%d ms)", cv_id, len(jobs), elapsed)
        else:
            _log.info("CV %d: row gone during matching, dropped", cv_id)
        return True
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        _log.warning(
            "CV %d: matching failed (%s); matches_updated_at stays NULL",
            cv_id,
            type(exc).__name__,
        )
        return False


def _match_pending_cv(conn: psycopg.Connection, skipped: set[int]) -> None:
    """Pick one done CV without matches and compute matches for it. Never raises.

    CVs that repeatedly fail (invalid profile or exception) are added to
    *skipped* and excluded from future queries during this worker run.
    """
    try:
        row = conn.execute(
            """
            SELECT id, profile FROM cvs
            WHERE profile_status = 'done' AND matches_updated_at IS NULL
            AND NOT (id = ANY(%s))
            ORDER BY profile_updated_at
            LIMIT 1
            """,
            (list(skipped),),
        ).fetchone()
        if row is None:
            return
        cv_id, profile_data = row
        try:
            profile = CVProfile.model_validate(profile_data)
        except Exception as exc:  # noqa: BLE001
            conn.rollback()
            _log.warning(
                "CV %d: invalid profile, skipping pending match (%s)",
                cv_id,
                type(exc).__name__,
            )
            skipped.add(cv_id)
            return
        ok = _run_matching(conn, cv_id, profile)
        if not ok:
            skipped.add(cv_id)
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        _log.warning("_match_pending_cv: unexpected error (%s)", type(exc).__name__)


def _process_one(conn: psycopg.Connection, cap: _DailyCap) -> str:
    """Claim and process one pending CV.

    Returns:
        ``"cap"``   — daily cap reached; no CV claimed.
        ``"none"``  — queue is empty; no CV claimed.
        ``"done"``  — CV processed (profile saved or permanently failed).
        ``"retry"`` — temporary error; CV released back to pending.
    """
    if not cap.available():
        return "cap"

    row = claim_next(conn)
    if row is None:
        return "none"

    cv_id, attempt, text = row
    cap.use()
    t0 = time.monotonic()
    outcome = "done"
    result = "done"

    try:
        try:
            profile = build_cv_profile(text)
        except _PydanticValidationError as exc:
            # Pydantic error messages may contain CV-derived content; use class name only.
            if attempt >= _MAX_ATTEMPTS:
                outcome = "failed" if save_failed(conn, cv_id, attempt, MODEL, type(exc).__name__) else "dropped"
            else:
                if release_for_retry(conn, cv_id, attempt):
                    outcome = "retry"
                    result = "retry"
                else:
                    outcome = "dropped"
                    result = "retry"
            return result
        except ValueError:
            # Empty or oversized text — permanent; fixed reason string, not str(exc).
            outcome = (
                "failed"
                if save_failed(conn, cv_id, attempt, MODEL, "invalid CV text: empty or too long")
                else "dropped"
            )
            return result  # "done"
        except Exception as exc:  # noqa: BLE001
            if _is_temporary(exc):
                if attempt >= _MAX_ATTEMPTS:
                    outcome = (
                        "failed"
                        if save_failed(conn, cv_id, attempt, MODEL, f"{type(exc).__name__}: attempts exhausted")
                        else "dropped"
                    )
                else:
                    if release_for_retry(conn, cv_id, attempt):
                        outcome = "retry"
                        result = "retry"
                    else:
                        outcome = "dropped"
                        result = "retry"
            else:
                outcome = (
                    "failed"
                    if save_failed(conn, cv_id, attempt, MODEL, type(exc).__name__)
                    else "dropped"
                )
            return result

        profile_json = json.dumps(profile.model_dump(mode="json"))
        if save_done(conn, cv_id, attempt, profile_json, MODEL):
            _run_matching(conn, cv_id, profile)
        else:
            outcome = "dropped"
        return result  # "done"

    finally:
        elapsed = int((time.monotonic() - t0) * 1000)
        _log.info("CV %d attempt %d: %s (%d ms)", cv_id, attempt, outcome, elapsed)


def _interruptible_sleep(seconds: float) -> None:
    """Sleep for *seconds*, waking up at most 1 s late when _stop is set."""
    deadline = time.monotonic() + seconds
    while not _stop:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(1.0, remaining))


def run(
    conn: psycopg.Connection,
    cap: _DailyCap,
    *,
    once: bool,
    poll_interval: int,
) -> None:
    """Run the worker loop."""
    signal.signal(signal.SIGINT, _sigint_handler)
    signal.signal(signal.SIGTERM, _sigint_handler)
    reset_stuck(conn, _RESET_STUCK_TIMEOUT, _RESET_STUCK_MAX_ATTEMPTS)

    if once:
        _process_one(conn, cap)
        return

    skipped: set[int] = set()
    backoff = 0
    while not _stop:
        if backoff > 0:
            _interruptible_sleep(backoff)
            if _stop:
                break

        _match_pending_cv(conn, skipped)
        result = _process_one(conn, cap)

        if result == "retry":
            backoff = min(
                backoff * 2 if backoff > 0 else _BACKOFF_INITIAL,
                _BACKOFF_MAX,
            )
        else:
            backoff = 0
            if result in ("none", "cap"):
                _interruptible_sleep(poll_interval)

    _log.info("Worker stopped.")


def main() -> None:
    parser = argparse.ArgumentParser(description="CV profile worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Process at most one CV and exit (for testing or scheduled runs)",
    )
    parser.add_argument(
        "--poll-interval",
        type=int,
        default=5,
        metavar="SECONDS",
        help="Seconds to wait when the queue is empty (default: 5)",
    )
    args = parser.parse_args()

    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL is not set; cannot start worker")

    max_requests = int(os.environ.get("WORKER_MAX_REQUESTS_PER_DAY", "15"))
    cap = _DailyCap(max_requests)

    with psycopg.connect(db_url) as conn:
        run(conn, cap, once=args.once, poll_interval=args.poll_interval)


if __name__ == "__main__":
    main()
