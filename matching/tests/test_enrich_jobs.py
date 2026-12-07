"""Tests for matching.enrich_jobs."""

from __future__ import annotations

import os
from unittest.mock import MagicMock, patch

import pytest

from matching.enrich_jobs import _enrich_one, _jobs_to_enrich, _upsert_done, _upsert_failed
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
            result = _enrich_one(conn, 1, "job description", "hash123", 0)
        assert isinstance(result, JobRequirements)

    def test_success_upserts_done(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", return_value=_empty_reqs()),
            patch("matching.enrich_jobs._upsert_done") as mock_upsert,
        ):
            _enrich_one(conn, 1, "text", "hash", 0)
        mock_upsert.assert_called_once()

    def test_failure_returns_none(self):
        conn = MagicMock()
        with patch("matching.enrich_jobs.extract_requirements", side_effect=RuntimeError("API")):
            result = _enrich_one(conn, 1, "text", "hash", 0)
        assert result is None

    def test_failure_upserts_failed(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", side_effect=OSError("timeout")),
            patch("matching.enrich_jobs._upsert_failed") as mock_fail,
        ):
            _enrich_one(conn, 1, "text", "hash", 0)
        mock_fail.assert_called_once()
        error_arg = mock_fail.call_args[0][2]
        assert error_arg == "OSError"  # class name only, not message

    def test_text_truncated_to_20000_chars(self):
        conn = MagicMock()
        long_text = "x" * 25_000
        captured = {}

        def capture(text):
            captured["text"] = text
            return _empty_reqs()

        with patch("matching.enrich_jobs.extract_requirements", side_effect=capture):
            _enrich_one(conn, 1, long_text, "hash", 0)

        assert len(captured["text"]) == 20_000

    def test_attempts_incremented_by_one(self):
        conn = MagicMock()
        with (
            patch("matching.enrich_jobs.extract_requirements", return_value=_empty_reqs()),
            patch("matching.enrich_jobs._upsert_done") as mock_upsert,
        ):
            _enrich_one(conn, 1, "text", "hash", 2)
        # new_attempts = existing_attempts + 1
        assert mock_upsert.call_args[0][4] == 3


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
        conn.execute.return_value.fetchall.return_value = [(1, "desc", "abc123", 2)]
        result = _jobs_to_enrich(conn, 10)
        assert len(result) == 1
        job_id, text, content_hash, attempts = result[0]
        assert job_id == 1
        assert text == "desc"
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


class TestDryRun:
    def test_dry_run_does_not_call_extract_requirements(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs", "--dry-run"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=[(1, "t", "h", 0)]),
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
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=[(1, "text", "hash", 0)]),
            patch("matching.enrich_jobs._enrich_one", return_value=_empty_reqs()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job") as mock_save,
        ):
            main()

        mock_save.assert_called_once()
        job_id_arg = mock_save.call_args[0][1]
        assert job_id_arg == 1

    def test_save_match_for_job_not_called_on_failure(self):
        from matching.enrich_jobs import main

        mock_conn = MagicMock()
        with (
            patch("matching.enrich_jobs.psycopg.connect", return_value=_mock_connect(mock_conn)),
            patch.dict(os.environ, {"DATABASE_URL": "postgres://test"}),
            patch("sys.argv", ["enrich_jobs"]),
            patch("matching.enrich_jobs._jobs_to_enrich", return_value=[(1, "text", "hash", 0)]),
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
            patch(
                "matching.enrich_jobs._jobs_to_enrich",
                return_value=[(1, "t", "h", 0), (2, "t", "h", 0)],
            ),
            patch("matching.enrich_jobs._enrich_one", return_value=_empty_reqs()),
            patch("matching.enrich_jobs.load_done_cvs", return_value=[]),
            patch("matching.enrich_jobs.save_match_for_job", side_effect=RuntimeError("db")),
            patch("matching.enrich_jobs.time.sleep"),  # skip 13 s delay
        ):
            main()  # must not raise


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
    _db_conn.execute("DELETE FROM jobs WHERE source = 'test_enrich_jobs'")
    _db_conn.commit()


def _insert_active_job(conn, *, with_description: bool = True) -> int:
    row = conn.execute(
        """
        INSERT INTO jobs (source, source_job_id, url, title, is_active, description)
        VALUES ('test_enrich_jobs', 'ej-job-1', 'http://example.com/ej', 'EJ Test Job',
                true, %s)
        ON CONFLICT (source, source_job_id) DO UPDATE SET title = EXCLUDED.title
        RETURNING id
        """,
        ("Python developer role" if with_description else None,),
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
        job_id = _insert_active_job(_db_conn, with_description=False)
        result = _jobs_to_enrich(_db_conn, 100)
        ids = [r[0] for r in result]
        assert job_id not in ids
