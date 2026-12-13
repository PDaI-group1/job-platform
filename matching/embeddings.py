"""
Shared embedding utilities for matching.match and matching.skills.

embed(texts) returns a (n, 384) float32 numpy array.  It tries a
PostgreSQL cache (skill_embeddings table, requires DATABASE_URL and pgvector)
and falls back to an in-memory dict when the database is unavailable.
"""

from __future__ import annotations

import logging
import os
from functools import lru_cache

import numpy as np
from sentence_transformers import SentenceTransformer

_log = logging.getLogger(__name__)

EMBEDDING_MODEL = "all-MiniLM-L6-v2"

_memory_cache: dict[str, np.ndarray] = {}
_db_warned = False


@lru_cache(maxsize=1)
def _get_model() -> SentenceTransformer:
    return SentenceTransformer(EMBEDDING_MODEL)


def embed(texts: list[str]) -> np.ndarray:
    """Return a (len(texts), 384) float32 embedding matrix.

    Row order matches input order.  Uses a PostgreSQL cache when DATABASE_URL
    is set; falls back to an in-memory dict when the database is unreachable.
    """
    if not texts:
        return np.empty((0, 384), dtype=np.float32)
    db_url = os.environ.get("DATABASE_URL")
    if db_url:
        try:
            return _embed_db(texts, db_url)
        except Exception as exc:  # noqa: BLE001
            global _db_warned
            if not _db_warned:
                _log.warning(
                    "Embedding DB cache unavailable (%s); using in-memory fallback", exc
                )
                _db_warned = True
    return _embed_memory(texts)


def cos_sim_matrix(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Cosine similarity between every row of a and every row of b.

    Returns shape (len(a), len(b)).
    """
    a_norm = a / (np.linalg.norm(a, axis=1, keepdims=True) + 1e-9)
    b_norm = b / (np.linalg.norm(b, axis=1, keepdims=True) + 1e-9)
    return (a_norm @ b_norm.T).astype(np.float32)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _encode_missing(texts: list[str], cached: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Encode texts not already present in cached and return them as a dict."""
    missing = [t for t in texts if t not in cached]
    if not missing:
        return {}
    vecs: np.ndarray = _get_model().encode(missing, convert_to_tensor=False, show_progress_bar=False)
    return {text: vecs[i].astype(np.float32) for i, text in enumerate(missing)}


def _embed_memory(texts: list[str]) -> np.ndarray:
    new = _encode_missing(texts, _memory_cache)
    _memory_cache.update(new)
    return np.array([_memory_cache[t] for t in texts], dtype=np.float32)


def _vector_to_array(value: object) -> np.ndarray:
    to_numpy = getattr(value, "to_numpy", None)
    return np.asarray(to_numpy() if to_numpy else value, dtype=np.float32)


def _embed_db(texts: list[str], db_url: str) -> np.ndarray:
    import psycopg
    from pgvector.psycopg import register_vector

    with psycopg.connect(db_url) as conn:
        register_vector(conn)

        rows = conn.execute(
            "SELECT skill, embedding FROM skill_embeddings"
            " WHERE model = %s AND skill = ANY(%s)",
            (EMBEDDING_MODEL, texts),
        ).fetchall()
        cached: dict[str, np.ndarray] = {row[0]: _vector_to_array(row[1]) for row in rows}

        new = _encode_missing(texts, cached)
        if new:
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO skill_embeddings (model, skill, embedding)"
                    " VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    [(EMBEDDING_MODEL, skill, vec.tolist()) for skill, vec in new.items()],
                )
            conn.commit()
            cached.update(new)

        return np.array([cached[t] for t in texts], dtype=np.float32)
