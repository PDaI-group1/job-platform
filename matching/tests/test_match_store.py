"""Tests for matching.match_store."""

from __future__ import annotations

import os
from unittest.mock import MagicMock, patch

import psycopg
import pytest

from matching.cv_schemas import CVProfile
from matching.match_schemas import MatchResult
from matching.match_store import (
    load_done_cvs,
    load_job_requirements,
    save_match_for_job,
    save_matches_for_cv,
)
from matching.schemas import JobRequirements


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _empty_profile() -> CVProfile:
    return CVProfile(skills=[], skill_matches=[], experience=[], education=[], languages=[])


def _empty_reqs() -> JobRequirements:
    return JobRequirements(
        must_have_skills=[], nice_to_have_skills=[], seniority=None, required_languages=[]
    )


def _conn() -> tuple[MagicMock, MagicMock]:
    conn = MagicMock(spec=psycopg.Connection)
    cur = conn.cursor.return_value.__enter__.return_value
    return conn, cur


def _mock_result(score: float | None = 50.0) -> MatchResult:
    return MatchResult(score=score, must_have=[], nice_to_have=[], languages=[])


# ---------------------------------------------------------------------------
# Unit: save_matches_for_cv
# ---------------------------------------------------------------------------


class TestSaveMatchesForCv:
    def test_saves_rows_and_sets_matches_updated_at(self):
        conn, cur = _conn()
        jobs = [(1, _empty_reqs()), (2, _empty_reqs())]

        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
            result = save_matches_for_cv(conn, 42, _empty_profile(), jobs)

        assert result is True
        cur.executemany.assert_called_once()
        rows_written = cur.executemany.call_args[0][1]
        assert len(rows_written) == 2
        # Both rows reference the correct cv_id
        assert all(r[0] == 42 for r in rows_written)
        # matches_updated_at set
        sql = conn.execute.call_args[0][0]
        assert "matches_updated_at" in sql
        conn.commit.assert_called_once()

    def test_empty_jobs_still_sets_matches_updated_at(self):
        conn, cur = _conn()
        result = save_matches_for_cv(conn, 42, _empty_profile(), [])

        assert result is True
        cur.executemany.assert_not_called()
        sql = conn.execute.call_args[0][0]
        assert "matches_updated_at" in sql
        conn.commit.assert_called_once()

    def test_fk_violation_returns_false_and_rolls_back(self):
        conn, cur = _conn()
        cur.executemany.side_effect = psycopg.errors.ForeignKeyViolation()

        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
            result = save_matches_for_cv(conn, 99, _empty_profile(), [(1, _empty_reqs())])

        assert result is False
        conn.rollback.assert_called_once()
        conn.commit.assert_not_called()

    def test_score_stored_per_job(self):
        """score column comes from MatchResult.score."""
        conn, cur = _conn()
        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result(score=75.0)):
            save_matches_for_cv(conn, 1, _empty_profile(), [(10, _empty_reqs())])

        rows = cur.executemany.call_args[0][1]
        assert rows[0][2] == 75.0  # score column

    def test_null_score_stored_when_no_must_haves(self):
        conn, cur = _conn()
        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result(score=None)):
            save_matches_for_cv(conn, 1, _empty_profile(), [(10, _empty_reqs())])

        rows = cur.executemany.call_args[0][1]
        assert rows[0][2] is None

    def test_generic_error_rolls_back_and_reraises(self):
        conn, cur = _conn()
        cur.executemany.side_effect = RuntimeError("unexpected")

        with pytest.raises(RuntimeError):
            with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
                save_matches_for_cv(conn, 1, _empty_profile(), [(1, _empty_reqs())])

        conn.rollback.assert_called_once()

    def test_connection_usable_after_error(self):
        """After rollback, the connection is reusable for the next call."""
        conn, cur = _conn()
        cur.executemany.side_effect = RuntimeError("db error")

        with pytest.raises(RuntimeError):
            with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
                save_matches_for_cv(conn, 1, _empty_profile(), [(1, _empty_reqs())])

        conn.rollback.assert_called_once()
        # Reset — connection is clean after rollback.
        cur.executemany.side_effect = None
        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
            result = save_matches_for_cv(conn, 2, _empty_profile(), [(1, _empty_reqs())])
        assert result is True


# ---------------------------------------------------------------------------
# Unit: save_match_for_job
# ---------------------------------------------------------------------------


class TestSaveMatchForJob:
    def test_returns_count_of_rows(self):
        conn, cur = _conn()
        cvs = [(1, _empty_profile()), (2, _empty_profile())]

        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
            n = save_match_for_job(conn, 10, _empty_reqs(), cvs)

        assert n == 2
        cur.executemany.assert_called_once()
        conn.commit.assert_called_once()

    def test_does_not_set_matches_updated_at(self):
        conn, _ = _conn()
        with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
            save_match_for_job(conn, 10, _empty_reqs(), [(1, _empty_profile())])

        conn.execute.assert_not_called()

    def test_empty_cvs_returns_zero_without_db_call(self):
        conn, cur = _conn()
        n = save_match_for_job(conn, 10, _empty_reqs(), [])

        assert n == 0
        cur.executemany.assert_not_called()
        conn.commit.assert_not_called()

    def test_generic_error_rolls_back_and_reraises(self):
        conn, cur = _conn()
        cur.executemany.side_effect = RuntimeError("unexpected")

        with pytest.raises(RuntimeError):
            with patch("matching.match_store.match_cv_to_job", return_value=_mock_result()):
                save_match_for_job(conn, 1, _empty_reqs(), [(1, _empty_profile())])

        conn.rollback.assert_called_once()


# ---------------------------------------------------------------------------
# Unit: load_job_requirements
# ---------------------------------------------------------------------------


class TestLoadJobRequirements:
    def test_returns_parsed_requirements(self):
        req_dict = {
            "must_have_skills": [], "nice_to_have_skills": [],
            "seniority": None, "required_languages": [],
        }
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = [(1, req_dict), (2, req_dict)]

        result = load_job_requirements(conn)

        assert len(result) == 2
        assert result[0][0] == 1
        assert isinstance(result[0][1], JobRequirements)

    def test_skips_invalid_rows(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = [(1, {"bad": "data"})]

        result = load_job_requirements(conn)

        assert result == []

    def test_empty_db_returns_empty_list(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = []

        assert load_job_requirements(conn) == []


# ---------------------------------------------------------------------------
# Unit: load_done_cvs
# ---------------------------------------------------------------------------


class TestLoadDoneCvs:
    def test_returns_parsed_profiles(self):
        profile_dict = {
            "skills": [], "skill_matches": [], "experience": [],
            "education": [], "languages": [],
        }
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = [(1, profile_dict), (2, profile_dict)]

        result = load_done_cvs(conn)

        assert len(result) == 2
        assert result[0][0] == 1
        assert isinstance(result[0][1], CVProfile)

    def test_skips_invalid_profiles(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = [(1, {"bad": "data"})]

        result = load_done_cvs(conn)

        assert result == []

    def test_empty_db_returns_empty_list(self):
        conn = MagicMock()
        conn.execute.return_value.fetchall.return_value = []

        assert load_done_cvs(conn) == []


# ---------------------------------------------------------------------------
# Integration (skipped unless TEST_DATABASE_URL is set)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def _db_conn():
    db_url = os.environ.get("TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("TEST_DATABASE_URL not set")
    psycopg_mod = pytest.importorskip("psycopg")
    conn = psycopg_mod.connect(db_url)
    yield conn
    conn.close()


@pytest.fixture()
def _clean_matches(_db_conn):
    _db_conn.rollback()
    yield
    _db_conn.rollback()
    _db_conn.execute(
        "DELETE FROM cvs WHERE access_token_hash = 'test_match_store_hash'"
    )
    _db_conn.execute(
        "DELETE FROM jobs WHERE source = 'test_match_store'"
    )
    _db_conn.commit()


def _insert_test_job(conn) -> int:
    row = conn.execute(
        """
        INSERT INTO jobs (source, source_job_id, url, title, is_active, description)
        VALUES ('test_match_store', 'ms-job-1', 'http://example.com', 'Test Job', true, 'Python developer')
        ON CONFLICT (source, source_job_id) DO UPDATE SET title = EXCLUDED.title
        RETURNING id
        """
    ).fetchone()
    conn.commit()
    return row[0]


def _insert_test_cv(conn, *, status: str = "done") -> int:
    profile = {
        "skills": [], "skill_matches": [], "experience": [],
        "education": [], "languages": [],
    }
    row = conn.execute(
        """
        INSERT INTO cvs (access_token_hash, text, profile_status, profile)
        VALUES ('test_match_store_hash', 'cv text', %s, %s::jsonb)
        RETURNING id
        """,
        (status, '{"skills":[],"skill_matches":[],"experience":[],"education":[],"languages":[]}'),
    ).fetchone()
    conn.commit()
    return row[0]


class TestIntegration:
    def test_save_matches_sets_matches_updated_at(self, _db_conn, _clean_matches):
        cv_id = _insert_test_cv(_db_conn)
        saved = save_matches_for_cv(_db_conn, cv_id, _empty_profile(), [])
        assert saved is True

        row = _db_conn.execute(
            "SELECT matches_updated_at FROM cvs WHERE id = %s", (cv_id,)
        ).fetchone()
        assert row[0] is not None

    def test_load_done_cvs_returns_done_rows(self, _db_conn, _clean_matches):
        cv_id = _insert_test_cv(_db_conn, status="done")
        result = load_done_cvs(_db_conn)
        ids = [r[0] for r in result]
        assert cv_id in ids
