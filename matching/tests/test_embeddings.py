"""Tests for matching.embeddings — no real model or DB required."""

from __future__ import annotations

import logging
import os
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from matching.embeddings import EMBEDDING_MODEL, _vector_to_array, cos_sim_matrix, embed


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def reset_module_state():
    """Clear in-memory cache and warning flag before and after each test."""
    import matching.embeddings as emb
    emb._memory_cache.clear()
    emb._db_warned = False
    yield
    emb._memory_cache.clear()
    emb._db_warned = False


def _make_model_mock() -> MagicMock:
    """Return a mock whose encode() assigns each unique text a distinct unit vector.

    Uses a 16-dimensional space; supports up to 16 unique texts per mock instance
    without collisions.
    """
    text_to_idx: dict[str, int] = {}
    dim = 16

    def encode(texts: list[str], **kwargs: object) -> np.ndarray:
        vecs = np.zeros((len(texts), dim), dtype=np.float32)
        for i, t in enumerate(texts):
            if t not in text_to_idx:
                text_to_idx[t] = len(text_to_idx) % dim
            vecs[i, text_to_idx[t]] = 1.0
        return vecs

    mock = MagicMock()
    mock.encode.side_effect = encode
    return mock


# ---------------------------------------------------------------------------
# Unit tests — in-memory path, no DB
# ---------------------------------------------------------------------------

class TestEmbedMemory:
    def test_output_shape(self):
        with patch("matching.embeddings._get_model", return_value=_make_model_mock()):
            result = embed(["a", "b", "c"])
        assert result.shape == (3, 16)
        assert result.dtype == np.float32

    def test_empty_input_returns_empty_array(self):
        result = embed([])
        assert result.shape == (0, 384)
        assert result.dtype == np.float32

    def test_order_preserved(self):
        """Rows in the output correspond to input texts in input order."""
        mock_model = _make_model_mock()
        with patch("matching.embeddings._get_model", return_value=mock_model):
            result = embed(["c", "a", "b"])
        import matching.embeddings as emb
        for i, t in enumerate(["c", "a", "b"]):
            np.testing.assert_array_equal(result[i], emb._memory_cache[t])

    def test_duplicate_input_rows_match(self):
        """Duplicate texts in the input produce identical rows in the output."""
        with patch("matching.embeddings._get_model", return_value=_make_model_mock()):
            result = embed(["x", "y", "x"])
        np.testing.assert_array_equal(result[0], result[2])
        assert not np.array_equal(result[0], result[1])

    def test_only_missing_texts_encoded(self):
        """Second embed() call encodes only the texts absent from the cache."""
        mock_model = _make_model_mock()
        with patch("matching.embeddings._get_model", return_value=mock_model):
            embed(["a", "b"])
            mock_model.encode.reset_mock()
            embed(["a", "c"])  # "a" is cached; only "c" should be encoded

        assert mock_model.encode.call_count == 1
        encoded = list(mock_model.encode.call_args[0][0])
        assert encoded == ["c"]

    def test_no_encode_when_all_cached(self):
        """No model.encode() call when all requested texts are already cached."""
        mock_model = _make_model_mock()
        with patch("matching.embeddings._get_model", return_value=mock_model):
            embed(["a"])
            mock_model.encode.reset_mock()
            embed(["a"])
        mock_model.encode.assert_not_called()


# ---------------------------------------------------------------------------
# DB fallback
# ---------------------------------------------------------------------------

class TestDbFallback:
    def test_falls_back_to_memory_on_db_error(self, monkeypatch: pytest.MonkeyPatch):
        """embed() works via in-memory cache when the DB raises an exception."""
        monkeypatch.setenv("DATABASE_URL", "postgresql://fake/db")
        with patch("matching.embeddings._get_model", return_value=_make_model_mock()), \
             patch("matching.embeddings._embed_db", side_effect=Exception("refused")):
            result = embed(["skill"])
        assert result.shape[0] == 1

    def test_warning_logged_exactly_once(self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture):
        """The DB-unavailable warning is emitted once per process, not on every call."""
        monkeypatch.setenv("DATABASE_URL", "postgresql://fake/db")
        with patch("matching.embeddings._get_model", return_value=_make_model_mock()), \
             patch("matching.embeddings._embed_db", side_effect=Exception("fail")), \
             caplog.at_level(logging.WARNING, logger="matching.embeddings"):
            embed(["a"])
            embed(["b"])
        warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
        assert len(warnings) == 1


# ---------------------------------------------------------------------------
# cos_sim_matrix
# ---------------------------------------------------------------------------

class TestCosSim:
    def test_identical_vectors_give_1(self):
        v = np.array([[1.0, 0.0, 0.0]], dtype=np.float32)
        assert cos_sim_matrix(v, v)[0, 0] == pytest.approx(1.0, abs=1e-5)

    def test_orthogonal_vectors_give_0(self):
        a = np.array([[1.0, 0.0]], dtype=np.float32)
        b = np.array([[0.0, 1.0]], dtype=np.float32)
        assert cos_sim_matrix(a, b)[0, 0] == pytest.approx(0.0, abs=1e-5)

    def test_output_shape(self):
        a = np.random.rand(3, 8).astype(np.float32)
        b = np.random.rand(5, 8).astype(np.float32)
        assert cos_sim_matrix(a, b).shape == (3, 5)


# ---------------------------------------------------------------------------
# Integration test — requires DATABASE_URL and migration 003 applied
# ---------------------------------------------------------------------------

class TestDbIntegration:
    def test_roundtrip(self):
        """Embed a skill, verify it's stored in DB, re-embed and get same vector."""
        if not os.environ.get("DATABASE_URL"):
            pytest.skip("DATABASE_URL not set")
        psycopg = pytest.importorskip("psycopg")
        register_vector = pytest.importorskip("pgvector.psycopg").register_vector

        skill = f"__test_embed_{os.urandom(4).hex()}__"
        db_url = os.environ["DATABASE_URL"]

        try:
            result1 = embed([skill])
            assert result1.shape == (1, 384)

            with psycopg.connect(db_url) as conn:
                register_vector(conn)
                row = conn.execute(
                    "SELECT embedding FROM skill_embeddings WHERE model = %s AND skill = %s",
                    (EMBEDDING_MODEL, skill),
                ).fetchone()
            assert row is not None
            np.testing.assert_array_almost_equal(result1[0], _vector_to_array(row[0]), decimal=5)

            result2 = embed([skill])
            np.testing.assert_array_almost_equal(result1[0], result2[0], decimal=5)

        finally:
            with psycopg.connect(db_url) as conn:
                conn.execute(
                    "DELETE FROM skill_embeddings WHERE model = %s AND skill = %s",
                    (EMBEDDING_MODEL, skill),
                )
                conn.commit()


class TestVectorToArray:
    def test_pgvector_vector_object(self):
        Vector = pytest.importorskip("pgvector").Vector
        result = _vector_to_array(Vector([0.5, 1.0, 2.0]))
        assert result.dtype == np.float32
        np.testing.assert_array_equal(result, np.array([0.5, 1.0, 2.0], dtype=np.float32))

    def test_numpy_array(self):
        result = _vector_to_array(np.array([1.0, 2.0], dtype=np.float64))
        assert result.dtype == np.float32
        np.testing.assert_array_equal(result, np.array([1.0, 2.0], dtype=np.float32))
