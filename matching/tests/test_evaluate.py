"""
Tests for matching.eval.evaluate.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

import pytest

from matching.eval.evaluate import GOOD, PARTIAL, _band, evaluate


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _write_labels(path: Path, rows: list[dict]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f, fieldnames=["cv", "ad", "cv_summary", "job_title", "label", "note"]
        )
        writer.writeheader()
        writer.writerows(rows)


def _write_results(path: Path, pairs: list[dict]) -> None:
    path.write_text(json.dumps({"pairs": pairs}), encoding="utf-8")


def _pair(cv: str, ad: str, score: float | None) -> dict:
    return {"cv": cv, "ad": ad, "score": score, "must_have": [], "nice_to_have": [], "languages": []}


def _label(cv: str, ad: str, label: str, note: str = "") -> dict:
    return {"cv": cv, "ad": ad, "cv_summary": "", "job_title": "", "label": label, "note": note}


# ---------------------------------------------------------------------------
# Unit: _band
# ---------------------------------------------------------------------------


class TestBand:
    def test_good_at_threshold(self):
        assert _band(GOOD) == "good"

    def test_just_below_good_is_partial(self):
        assert _band(GOOD - 0.1) == "partial"

    def test_partial_at_threshold(self):
        assert _band(PARTIAL) == "partial"

    def test_just_below_partial_is_poor(self):
        assert _band(PARTIAL - 0.1) == "poor"

    def test_zero_is_poor(self):
        assert _band(0) == "poor"

    def test_hundred_is_good(self):
        assert _band(100) == "good"


# ---------------------------------------------------------------------------
# Unit: evaluate
# ---------------------------------------------------------------------------


class TestEvaluate:
    def test_perfect_agreement(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad2.txt", "poor"),
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),   # band: good
            _pair("cv1.txt", "ad2.txt", 10.0),   # band: poor
        ])
        r = evaluate(labels, results)
        assert r["agreement"] == 1.0
        assert r["n_scored"] == 2
        assert r["disagreements"] == []

    def test_zero_agreement(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "poor"),
            _label("cv1.txt", "ad2.txt", "good"),
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),   # band: good  — disagrees
            _pair("cv1.txt", "ad2.txt", 10.0),   # band: poor  — disagrees
        ])
        r = evaluate(labels, results)
        assert r["agreement"] == 0.0
        assert len(r["disagreements"]) == 2

    def test_null_score_not_counted_in_agreement(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad2.txt", "poor"),  # ad2 has null score
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),
            _pair("cv1.txt", "ad2.txt", None),
        ])
        r = evaluate(labels, results)
        assert r["n_scored"] == 1
        assert r["n_null"] == 1
        assert r["agreement"] == 1.0  # only the non-null pair counts

    def test_null_pairs_in_output(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "partial"),
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", None),
        ])
        r = evaluate(labels, results)
        assert r["n_null"] == 1
        assert len(r["null_pairs"]) == 1
        assert r["null_pairs"][0]["cv"] == "cv1.txt"

    def test_empty_label_skipped(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad2.txt", ""),    # skipped
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),
            _pair("cv1.txt", "ad2.txt", 50.0),
        ])
        r = evaluate(labels, results)
        assert r["n_labelled"] == 1
        assert r["n_skipped"] == 1
        assert r["n_scored"] == 1

    def test_confusion_matrix_shape(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [_label("cv1.txt", "ad1.txt", "good")])
        _write_results(results, [_pair("cv1.txt", "ad1.txt", 80.0)])
        r = evaluate(labels, results)
        assert set(r["matrix"].keys()) == {"good", "partial", "poor"}
        for row in r["matrix"].values():
            assert set(row.keys()) == {"good", "partial", "poor"}

    def test_confusion_matrix_disagreement(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        # label=good but band=partial
        _write_labels(labels, [_label("cv1.txt", "ad1.txt", "good")])
        _write_results(results, [_pair("cv1.txt", "ad1.txt", 50.0)])
        r = evaluate(labels, results)
        assert r["matrix"]["good"]["partial"] == 1
        assert r["matrix"]["good"]["good"] == 0

    def test_mean_score_per_label(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad2.txt", "good"),
            _label("cv1.txt", "ad3.txt", "poor"),
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),
            _pair("cv1.txt", "ad2.txt", 90.0),
            _pair("cv1.txt", "ad3.txt", 10.0),
        ])
        r = evaluate(labels, results)
        assert r["mean_scores"]["good"] == pytest.approx(85.0)
        assert r["mean_scores"]["poor"] == pytest.approx(10.0)
        assert r["mean_scores"]["partial"] is None  # no partial labels

    def test_no_scored_pairs_agreement_is_zero(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [_label("cv1.txt", "ad1.txt", "good")])
        _write_results(results, [_pair("cv1.txt", "ad1.txt", None)])
        r = evaluate(labels, results)
        assert r["n_scored"] == 0
        assert r["agreement"] == 0.0

    # fix 1: semicolon delimiter + UTF-8 BOM (Excel on Finnish/Polish Windows)
    def test_semicolon_bom_csv(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        # Write a semicolon-delimited file with a UTF-8 BOM
        bom = "\ufeff"
        content = (
            bom
            + "cv;ad;cv_summary;job_title;label;note\n"
            + "cv1.txt;ad1.txt;;; good ;a note\n"
        )
        labels.write_text(content, encoding="utf-8")
        _write_results(results, [_pair("cv1.txt", "ad1.txt", 80.0)])
        r = evaluate(labels, results)
        assert r["n_labelled"] == 1
        assert r["n_scored"] == 1
        assert r["agreement"] == 1.0  # "good" stripped → matches band good

    # fix 2: non-empty invalid label counted separately
    def test_invalid_label_counted(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad2.txt", "maybe"),   # invalid
        ])
        _write_results(results, [
            _pair("cv1.txt", "ad1.txt", 80.0),
            _pair("cv1.txt", "ad2.txt", 50.0),
        ])
        r = evaluate(labels, results)
        assert r["n_invalid"] == 1
        assert r["n_skipped"] == 0   # empty labels are separate
        assert r["n_labelled"] == 1  # only the valid label

    # fix 2: label normalised to lowercase
    def test_label_case_normalised(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [_label("cv1.txt", "ad1.txt", "GOOD")])
        _write_results(results, [_pair("cv1.txt", "ad1.txt", 80.0)])
        r = evaluate(labels, results)
        assert r["n_labelled"] == 1
        assert r["agreement"] == 1.0

    # fix 3: agree_count is exact (23/40, not rounded float)
    def test_agree_count_exact(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        pairs_j = []
        rows = []
        for i in range(40):
            cv = f"cv{i}.txt"
            ad = f"ad{i}.txt"
            # First 23 agree (label=good, score=80 → band good)
            # Remaining 17 disagree (label=good, score=10 → band poor)
            score = 80.0 if i < 23 else 10.0
            rows.append(_label(cv, ad, "good"))
            pairs_j.append(_pair(cv, ad, score))
        _write_labels(labels, rows)
        _write_results(results, pairs_j)
        r = evaluate(labels, results)
        assert r["agree_count"] == 23
        assert r["n_scored"] == 40
        assert r["agreement"] == pytest.approx(23 / 40)

    # fix 4: row with no matching pair in results counted as unknown
    def test_unknown_pair_not_counted_as_null(self, tmp_path):
        labels = tmp_path / "labels.csv"
        results = tmp_path / "results.json"
        _write_labels(labels, [
            _label("cv1.txt", "ad1.txt", "good"),
            _label("cv1.txt", "ad_missing.txt", "good"),  # not in results
        ])
        _write_results(results, [_pair("cv1.txt", "ad1.txt", 80.0)])
        r = evaluate(labels, results)
        assert r["n_unknown"] == 1
        assert r["n_null"] == 0        # must NOT be counted as null
        assert r["n_scored"] == 1
        assert len(r["unknown_pairs"]) == 1
