"""Tests for matching.enrich_jobs."""

from __future__ import annotations

import os
from unittest.mock import MagicMock, patch

import pytest

from matching.enrich_jobs import (
    _QuotaError,
    _enrich_one,
    _is_quota_error,
    _jobs_to_enrich,
    _upsert_done,
    _upsert_failed,
)
from matching.schemas import JobRequirements


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _empty_reqs() -> JobRequirements:
    return JobRequirements(
        must_have_skills=[], nice_to_have_skills=[], seniority=None, required_languages=[]
    )


# ---------------------------------------------------------------------------
# Unit: _enrich_one
# ---------------------------------------------------------------------------


class TestEnrichOne:
    def test_success_returns_requirements(self):
        conn = MagicMock()
        with patch("matching.enrich_jobs.extract_requirements", return_value=_empty_reqs()):
            result = _enrich_one(conn, 1, "Title", "job description", "hash123", 0)
        assert isinstance(result, JobRequirements)

    def test_success_upserts_done(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", return_value=_empty_reqs()),
            patch("matching.enrich_jobs._upsert_done") as mock_upsert,
        ):
            _enrich_one(conn, 1, "Title", "text", "hash", 0)
        mock_upsert.assert_called_once()

    def test_failure_returns_none(self):
        conn = MagicMock()
        with patch("matching.enrich_jobs.extract_requirements", side_effect=RuntimeError("API")):
            result = _enrich_one(conn, 1, "Title", "text", "hash", 0)
        assert result is None

    def test_failure_upserts_failed(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", side_effect=OSError("timeout")),
            patch("matching.enrich_jobs._upsert_failed") as mock_fail,
        ):
            _enrich_one(conn, 1, "Title", "text", "hash", 0)
        mock_fail.assert_called_once()
        error_arg = mock_fail.call_args[0][2]
        assert error_arg == "OSError"  # class name only, not message

    def test_failure_rolls_back_before_upsert_failed(self):
        """Rollback clears the aborted transaction before writing the failed row."""
        conn = MagicMock()
        call_order = []
        conn.rollback.side_effect = lambda: call_order.append("rollback")

        with (
            patch("matching.enrich_jobs.extract_requirements", side_effect=RuntimeError("fail")),
            patch("matching.enrich_jobs._upsert_failed", side_effect=lambda *a, **k: call_order.append("upsert")),
        ):
            _enrich_one(conn, 1, "Title", "text", "hash", 0)

        assert call_order == ["rollback", "upsert"]

    def test_text_is_title_plus_description(self):
        conn = MagicMock()
        captured = {}

        def capture(text):
            captured["text"] = text
            return _empty_reqs()

        with patch("matching.enrich_jobs.extract_requirements", side_effect=capture):
            _enrich_one(conn, 1, "Senior Python Dev", "Requirements: Python", "hash", 0)

        assert captured["text"].startswith("Senior Python Dev\n\nRequirements: Python")

    def test_text_truncated_to_20000_chars(self):
        conn = MagicMock()
        description = "x" * 25_000
        captured = {}

        def capture(text):
            captured["text"] = text
            return _empty_reqs()

        with patch("matching.enrich_jobs.extract_requirements", side_effect=capture):
            _enrich_one(conn, 1, "Title", description, "hash", 0)

        assert len(captured["text"]) == 20_000

    def test_attempts_incremented_by_one(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", return_value=_empty_reqs()),
            patch("matching.enrich_jobs._upsert_done") as mock_upsert,
        ):
            _enrich_one(conn, 1, "Title", "text", "hash", 2)
        # new_attempts = existing_attempts + 1
        assert mock_upsert.call_args[0][4] == 3

    def test_quota_error_raised_without_writing_failed(self):
        """429 error raises _QuotaError and does NOT write a failed row."""
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", side_effect=RuntimeError("quota")),
            patch("matching.enrich_jobs._is_quota_error", return_value=True),
            patch("matching.enrich_jobs._upsert_failed") as mock_fail,
        ):
            with pytest.raises(_QuotaError):
                _enrich_one(conn, 1, "Title", "text", "hash", 0)

        mock_fail.assert_not_called()
        conn.rollback.assert_not_called()  # no rollback before re-raising

    def test_non_quota_error_does_not_raise_quota_error(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", side_effect=RuntimeError("other")),
            patch("matching.enrich_jobs._is_quota_error", return_value=False),
        ):
            result = _enrich_one(conn, 1, "Title", "text", "hash", 0)
        assert result is None  # normal failure path


# ---------------------------------------------------------------------------
# Unit: _is_quota_error
# ---------------------------------------------------------------------------


class TestIsQuotaError:
    def test_plain_exception_is_not_quota_error(self):
        assert not _is_quota_error(RuntimeError("server error"))

    def test_value_error_is_not_quota_error(self):
        assert not _is_quota_error(ValueError("bad input"))


# ---------------------------------------------------------------------------
# Unit: _jobs_to_enrich
# ---------------------------------------------------------------------------


class TestJobsToEnrich:
    def test_passes_limit_to_query(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = []
        _jobs_to_enrich(conn, 7)
        params = conn.execute.call_args[0][1]
        assert 7 in params

    def test_returns_correct_tuple_shape(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = [(1, "Job Title", "desc", "abc123", 2)]
        result = _jobs_to_enrich(conn, 10)
        assert len(result) == 1
        job_id, title, description, content_hash, attempts = result[0]
        assert job_id == 1
        assert title == "Job Title"
        assert description == "desc"
        assert content_hash == "abc123"
        assert attempts == 2

    def test_empty_result(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = []
        assert _jobs_to_enrich(conn, 10) == []


# ---------------------------------------------------------------------------
# Unit: main() — dry-run and re-matching
# ---------------------------------------------------------------------------


def _mock_connect(mock_conn: MagicMock):
    """Return a psycopg.connect mock whose context manager yields mock_conn."""
    ctx = MagicMock()
    ctx.__enter__ = MagicMock(return_value=mock_conn)
    ctx.__exit__ = MagicMock(return_value=False)
    return ctx


# 5-tuple jobs used in main() tests (job_id, title, description, content_hash, attempts)
_ONE_JOB = [(1, "Title", "desc", "hash", 0)]
_TWO_JOBS = [(1, "T", "d", "h", 0), (2, "T", "d", "h", 0)]


class TestDryRun:
    def test_dry_run_does_not_call_extract_requirements(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs", "--dry-run"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_ONE_JOB),
            patch("matching.enrich_jobs.extract_requirements") as mock_extract,
        ):
            main()

        mock_extract.assert_not_called()


class TestMainRematching:
    def test_save_match_for_job_called_on_success(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_ONE_JOB),
            patch("matching.enrich_jobs._enrich_one", return_value=_empty_reqs()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job") as mock_save,
        ):
            main()

        mock_save.assert_called_once()
        assert mock_save.call_args[0][1] == 1  # job_id

    def test_save_match_for_job_not_called_on_failure(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_ONE_JOB),
            patch("matching.enrich_jobs._enrich_one", return_value=None),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job") as mock_save,
        ):
            main()

        mock_save.assert_not_called()

    def test_re_match_failure_does_not_abort_loop(self):
        """A crash in save_match_for_job should not stop processing other jobs."""
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_TWO_JOBS),
            patch("matching.enrich_jobs._enrich_one", return_value=_empty_reqs()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job", side_effect=RuntimeError("db")),
            patch("matching.enrich_jobs.time.sleep"),
        ):
            main()  # must not raise

    def test_re_match_failure_rolls_back(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_ONE_JOB),
            patch("matching.enrich_jobs._enrich_one", return_value=_empty_reqs()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job", side_effect=RuntimeError("db")),
        ):
            main()

        mock_conn.rollback.assert_called()


class TestQuotaStop:
    def test_quota_error_stops_after_first_job(self):
        """When _QuotaError is raised, only the first job is attempted."""
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_TWO_JOBS),
            patch("matching.enrich_jobs._enrich_one", side_effect=_QuotaError()) as mock_enrich,
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
        ):
            main()

        mock_enrich.assert_called_once()  # stopped after first job

    def test_quota_stop_does_not_write_failed_row(self):
        """_QuotaError is raised before _upsert_failed — no failed row written."""
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=_ONE_JOB),
            patch("matching.enrich_jobs._enrich_one", side_effect=_QuotaError()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs._upsert_failed") as mock_fail,
        ):
            main()

        mock_fail.assert_not_called()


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
def _clean_jobs(_db_conn):
    _db_conn.rollback()
    yield
    _db_conn.rollback()
    _db_conn.execute("DELETE FROM job_requirements WHERE job_id IN (SELECT id FROM jobs WHERE source = 'test_enrich_jobs')")
    _db_conn.execute("DELETE FROM jobs WHERE source = 'test_enrich_jobs'")
    _db_conn.commit()


def _insert_active_job(conn, *, with_description: bool = True, source_job_id: str = "ej-job-1") -> int:
    row = conn.execute(
        """
        INSERT INTO jobs (source, source_job_id, url, title, is_active, description)
        VALUES ('test_enrich_jobs', %s, 'http://example.com/ej', 'EJ Test Job',
                true, %s)
        ON CONFLICT (source, source_job_id) DO UPDATE SET title = EXCLUDED.title
        RETURNING id
        """,
        (source_job_id, "Python developer role" if with_description else None),
    ).fetchone()
    conn.commit()
    return row[0]


class TestIntegration:
    def test_job_with_no_requirements_row_is_picked_up(self, _db_conn, _clean_jobs):
        job_id = _insert_active_job(_db_conn)
        result = _jobs_to_enrich(_db_conn, 100)
        ids = [r[0] for r in result]
        assert job_id in ids

    def test_job_without_description_not_picked_up(self, _db_conn, _clean_jobs):
        job_id = _insert_active_job(_db_conn, with_description=False, source_job_id="ej-job-nodesc")
        result = _jobs_to_enrich(_db_conn, 100)
        ids = [r[0] for r in result]
        assert job_id not in ids

    def test_stale_hash_resets_attempts_to_zero(self, _db_conn, _clean_jobs):
        """When source_hash differs from content_hash, existing_attempts is reset to 0."""
        job_id = _insert_active_job(_db_conn, source_job_id="ej-job-stale")
        # Insert a job_requirements row with 2 failed attempts and an old source_hash.
        _db_conn.execute(
            """
            INSERT INTO job_requirements (job_id, status, attempts, source_hash)
            VALUES (%s, 'failed', 2, 'old-hash-that-differs')
            """,
            (job_id,),
        )
        _db_conn.commit()

        result = _jobs_to_enrich(_db_conn, 100)
        matching = [r for r in result if r[0] == job_id]
        assert len(matching) == 1
        # existing_attempts (index 4) is reset to 0 because source_hash differs.
        assert matching[0][4] == 0
