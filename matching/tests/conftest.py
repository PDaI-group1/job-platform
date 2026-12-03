"""
Test-suite guard: prevents any test from accidentally loading the real
SentenceTransformer model.  Tests that need embeddings must mock
matching.match.embed (or matching.embeddings._get_model) explicitly.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def _block_real_model():
    import matching.embeddings as emb

    with patch.object(
        emb,
        "_get_model",
        side_effect=RuntimeError(
            "Real SentenceTransformer loaded in tests — "
            "patch matching.match.embed (or matching.embeddings._get_model) instead."
        ),
    ):
        yield
