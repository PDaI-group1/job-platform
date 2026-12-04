"""
Tests for matching.worker and matching.cv_queue.

Unit tests mock all DB and LLM calls.
Integration tests require TEST_DATABASE_URL and are skipped otherwise.
"""

from __future__ import annotations

import json
import logging
import os
from unittest.mock import MagicMock, patch

import pytest
from pydantic import BaseModel, ValidationError as PydanticValidationError

from matching.worker import _DailyCap, _is_temporary, _process_one


def _make_validation_error() -> PydanticValidationError:
    """Return a real pydantic.ValidationError whose str() contains input values."""
    class _M(BaseModel):
        x: int

    try:
        _M.model_validate({"x": "SENSITIVE_CV_CONTENT"})
    except PydanticValidationError as exc:
        return exc
    raise AssertionError("expected ValidationError")  # pragma: no cover


# ---------------------------------------------------------------------------
# Unit: _DailyCap
# ---------------------------------------------------------------------------


class TestDailyCap:
    def test_allows_up_to_max(self):
        cap = _DailyCap(3)
        for _ in range(3):
            assert cap.available()
            cap.use()
        assert not cap.available()

    def test_zero_max_never_available(self):
        cap = _DailyCap(0)
        assert not cap.available()

    def test_logs_cap_reached_once(self, caplog):
        cap = _DailyCap(1)
        cap.available()  # prime _day
        cap.use()        # count = 1, now at cap
        with caplog.at_level(logging.WARNING, logger="matching.worker"):
            assert not cap.available()  # logs warning
            assert not cap.available()  # must NOT log again
        assert caplog.text.count("Daily cap") == 1


# ---------------------------------------------------------------------------
# Unit: _is_temporary
# ---------------------------------------------------------------------------


class TestIsTemporary:
    def test_value_error_not_temporary(self):
        assert not _is_temporary(ValueError("bad input"))

    def test_runtime_error_not_temporary(self):
        assert not _is_temporary(RuntimeError("oops"))

    def test_transport_error_is_temporary(self):
        httpx = pytest.importorskip("httpx")
        assert _is_temporary(httpx.TransportError("network down"))


# ---------------------------------------------------------------------------
# Unit: _process_one
# ---------------------------------------------------------------------------


class TestProcessOne:
    def _cap(self, max_requests: int = 10) -> _DailyCap:
        return _DailyCap(max_requests)

    def test_success(self):
        cap = self._cap()
        conn = MagicMock()
        mock_profile = MagicMock()
        mock_profile.model_dump.return_value = {"skills": []}

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv text")),
            patch("matching.worker.build_cv_profile", return_value=mock_profile),
            patch("matching.worker.save_done", return_value=True) as mock_save,
        ):
            result = _process_one(conn, cap)

        assert result == "done"
        mock_save.assert_called_once()
        profile_json = mock_save.call_args[0][3]
        assert json.loads(profile_json) == {"skills": []}

    def test_value_error_saves_failed_permanently(self):
        cap = self._cap()
        conn = MagicMock()

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "bad")),
            patch("matching.worker.build_cv_profile", side_effect=ValueError("empty CV")),
            patch("matching.worker.save_failed", return_value=True) as mock_fail,
        ):
            result = _process_one(conn, cap)

        assert result == "done"
        mock_fail.assert_called_once()
        reason = mock_fail.call_args[0][4]
        assert "invalid CV" in reason

    def test_temp_error_releases_for_retry(self):
        cap = self._cap()
        conn = MagicMock()

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=RuntimeError("503")),
            patch("matching.worker._is_temporary", return_value=True),
            patch("matching.worker.release_for_retry", return_value=True) as mock_rel,
        ):
            result = _process_one(conn, cap)

        assert result == "retry"
        mock_rel.assert_called_once_with(conn, 1, 1)

    def test_temp_error_attempts_exhausted_saves_failed(self):
        cap = self._cap()
        conn = MagicMock()

        with (
            patch("matching.worker.claim_next", return_value=(1, 3, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=RuntimeError("503")),
            patch("matching.worker._is_temporary", return_value=True),
            patch("matching.worker.save_failed", return_value=True) as mock_fail,
        ):
            result = _process_one(conn, cap)

        assert result == "done"
        mock_fail.assert_called_once()
        reason = mock_fail.call_args[0][4]
        assert "exhausted" in reason

    def test_non_temp_error_saves_failed_with_class_name_only(self):
        cap = self._cap()
        conn = MagicMock()

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=OSError("disk full")),
            patch("matching.worker._is_temporary", return_value=False),
            patch("matching.worker.save_failed", return_value=True) as mock_fail,
        ):
            result = _process_one(conn, cap)

        assert result == "done"
        reason = mock_fail.call_args[0][4]
        assert reason == "OSError"

    def test_save_done_false_is_dropped_silently(self):
        cap = self._cap()
        conn = MagicMock()
        mock_profile = MagicMock()
        mock_profile.model_dump.return_value = {}

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv")),
            patch("matching.worker.build_cv_profile", return_value=mock_profile),
            patch("matching.worker.save_done", return_value=False),
        ):
            result = _process_one(conn, cap)  # must not raise

        assert result == "done"

    def test_daily_cap_returns_cap_without_claiming(self):
        cap = self._cap(max_requests=0)
        conn = MagicMock()

        with patch("matching.worker.claim_next") as mock_claim:
            result = _process_one(conn, cap)

        assert result == "cap"
        mock_claim.assert_not_called()

    def test_empty_queue_returns_none(self):
        cap = self._cap()
        conn = MagicMock()

        with patch("matching.worker.claim_next", return_value=None):
            result = _process_one(conn, cap)

        assert result == "none"

    def test_validation_error_retries(self):
        cap = self._cap()
        conn = MagicMock()
        exc = _make_validation_error()

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=exc),
            patch("matching.worker.release_for_retry", return_value=True) as mock_rel,
        ):
            result = _process_one(conn, cap)

        assert result == "retry"
        mock_rel.assert_called_once_with(conn, 1, 1)

    def test_validation_error_exhausted_saves_failed(self):
        cap = self._cap()
        conn = MagicMock()
        exc = _make_validation_error()

        with (
            patch("matching.worker.claim_next", return_value=(1, 3, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=exc),
            patch("matching.worker.save_failed", return_value=True) as mock_fail,
        ):
            result = _process_one(conn, cap)

        assert result == "done"
        reason = mock_fail.call_args[0][4]
        assert reason == "ValidationError"
        assert "SENSITIVE_CV_CONTENT" not in reason

    def test_value_error_reason_is_fixed_string(self):
        cap = self._cap()
        conn = MagicMock()

        with (
            patch("matching.worker.claim_next", return_value=(1, 1, "cv")),
            patch("matching.worker.build_cv_profile", side_effect=ValueError("SENSITIVE: some cv content")),
            patch("matching.worker.save_failed", return_value=True) as mock_fail,
        ):
            _process_one(conn, cap)

        reason = mock_fail.call_args[0][4]
        assert reason == "invalid CV text: empty or too long"
        assert "SENSITIVE" not in reason


# ---------------------------------------------------------------------------
# Unit: run() — backoff growth
# ---------------------------------------------------------------------------


class TestRun:
    def test_backoff_grows_on_consecutive_retries(self):
        """Backoff should double each retry: 30 s → 60 s, not stay at 30 s."""
        import matching.worker as w

        call_count = [0]
        sleep_durations = []

        def mock_process(conn, cap):
            call_count[0] += 1
            if call_count[0] <= 2:
                return "retry"
            w._stop = True  # stop the loop after 3rd call
            return "done"

        def mock_sleep(seconds):
            sleep_durations.append(seconds)

        saved = w._stop
        w._stop = False
        try:
            with (
                patch("matching.worker._process_one", side_effect=mock_process),
                patch("matching.worker._interruptible_sleep", side_effect=mock_sleep),
                patch("matching.worker.reset_stuck"),
                patch("matching.worker.signal"),
            ):
                w.run(MagicMock(), _DailyCap(100), once=False, poll_interval=5)
        finally:
            w._stop = saved

        # First retry → sleep 30; second retry → sleep 60 (not 30 again).
        assert sleep_durations == [30, 60]


# ---------------------------------------------------------------------------
# Integration (skipped unless TEST_DATABASE_URL is set)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def _db_conn():
    db_url = os.environ.get("TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("TEST_DATABASE_URL not set")
    psycopg = pytest.importorskip("psycopg")
    conn = psycopg.connect(db_url)
    yield conn
    conn.close()


@pytest.fixture()
def _clean_cvs(_db_conn):
    _db_conn.rollback()
    yield
    _db_conn.rollback()
    _db_conn.execute("DELETE FROM cvs WHERE access_token_hash = 'test_worker_hash'")
    _db_conn.commit()


def _insert_cv(conn, *, status: str = "pending", attempts: int = 0) -> int:
    row = conn.execute(
        """
        INSERT INTO cvs (access_token_hash, text, profile_status, attempts)
        VALUES ('test_worker_hash', 'cv text for worker tests', %s, %s)
        RETURNING id
        """,
        (status, attempts),
    ).fetchone()
    conn.commit()
    return row[0]


class TestIntegration:
    def test_claim_and_no_double_claim(self, _db_conn, _clean_cvs):
        """Claiming moves the row to 'processing'; a second claim gets nothing."""
        from matching.cv_queue import claim_next

        cv_id = _insert_cv(_db_conn)
        row = claim_next(_db_conn)

        assert row is not None
        assert row[0] == cv_id
        assert row[1] == 1  # attempts incremented from 0 to 1

        assert claim_next(_db_conn) is None

    def test_save_done_marks_row_done(self, _db_conn, _clean_cvs):
        from matching.cv_queue import claim_next, save_done

        cv_id = _insert_cv(_db_conn)
        _, attempt, _ = claim_next(_db_conn)

        saved = save_done(_db_conn, cv_id, attempt, '{"skills": []}', "test-model")
        assert saved

        row = _db_conn.execute(
            "SELECT profile_status, profile_model FROM cvs WHERE id = %s", (cv_id,)
        ).fetchone()
        assert row[0] == "done"
        assert row[1] == "test-model"

    def test_stale_attempt_save_returns_false(self, _db_conn, _clean_cvs):
        """Saving with the wrong attempt number is a no-op."""
        from matching.cv_queue import save_done

        cv_id = _insert_cv(_db_conn, status="processing", attempts=2)
        assert not save_done(_db_conn, cv_id, 1, '{}', "test-model")

    def test_deleted_row_save_returns_false(self, _db_conn, _clean_cvs):
        """Saving to a deleted row is a no-op."""
        from matching.cv_queue import claim_next, save_done

        cv_id = _insert_cv(_db_conn, status="processing", attempts=1)
        _db_conn.execute("DELETE FROM cvs WHERE id = %s", (cv_id,))
        _db_conn.commit()

        assert not save_done(_db_conn, cv_id, 1, '{}', "test-model")

    def test_reset_stuck_returns_to_pending(self, _db_conn, _clean_cvs):
        """A processing row with an old timestamp is reset to pending."""
        from matching.cv_queue import reset_stuck

        cv_id = _insert_cv(_db_conn)
        _db_conn.execute(
            """
            UPDATE cvs
            SET profile_status = 'processing',
                attempts = 1,
                processing_started_at = now() - '15 minutes'::interval
            WHERE id = %s
            """,
            (cv_id,),
        )
        _db_conn.commit()

        n = reset_stuck(_db_conn, "10 minutes", 3)
        assert n >= 1

        row = _db_conn.execute(
            "SELECT profile_status FROM cvs WHERE id = %s", (cv_id,)
        ).fetchone()
        assert row[0] == "pending"
