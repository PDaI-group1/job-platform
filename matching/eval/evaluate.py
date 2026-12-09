"""
Evaluate the matcher against manually labelled CV–job pairs.

Usage:
    python -m matching.eval.evaluate

Reads  matching/eval/labels.csv   (label: good | partial | poor)
Reads  matching/match_results.json
Writes matching/eval/results.md

Null-score pairs (ads with no must-have skills extracted) are reported
separately and are not counted in the agreement calculation.
Rows with an empty label are skipped.
"""

from __future__ import annotations

import csv
import json
import logging
import sys
from pathlib import Path

# Score bands — set before looking at results.
GOOD = 70     # score >= GOOD    → "good"
PARTIAL = 40  # score >= PARTIAL → "partial", else → "poor"

_BANDS = ["good", "partial", "poor"]
_VALID_LABELS = frozenset(_BANDS)

_HERE = Path(__file__).parent
_MATCHING = _HERE.parent
_LABELS_CSV = _HERE / "labels.csv"
_RESULTS_JSON = _MATCHING / "match_results.json"
_RESULTS_MD = _HERE / "results.md"

_log = logging.getLogger(__name__)

_MISSING = object()  # sentinel — key absent from scores dict


def _band(score: float) -> str:
    if score >= GOOD:
        return "good"
    if score >= PARTIAL:
        return "partial"
    return "poor"


def _chance_agreement(matrix: dict[str, dict[str, int]], n: int) -> float:
    """Expected agreement by chance from label and band marginals."""
    if n == 0:
        return 0.0
    label_totals = {lb: sum(matrix[lb].values()) for lb in _BANDS}
    band_totals = {b: sum(matrix[lb][b] for lb in _BANDS) for b in _BANDS}
    return sum((label_totals[k] / n) * (band_totals[k] / n) for k in _BANDS)


def _cohens_kappa(observed: float, expected: float) -> float | None:
    """Cohen's kappa = (observed - expected) / (1 - expected).

    Returns None when expected == 1 (degenerate: all items in one cell).
    """
    if expected >= 1.0:
        return None
    return (observed - expected) / (1.0 - expected)


def _load_scores(results_path: Path) -> dict[tuple[str, str], float | None]:
    data = json.loads(results_path.read_text(encoding="utf-8"))
    return {(p["cv"], p["ad"]): p["score"] for p in data["pairs"]}


def _read_labels(labels_path: Path) -> list[dict]:
    """Read labels.csv, tolerating UTF-8 BOM and semicolon delimiters (Excel)."""
    with labels_path.open(encoding="utf-8-sig", newline="") as f:
        sample = f.read(4096)
        f.seek(0)
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;")
        except csv.Error:
            dialect = csv.excel  # type: ignore[assignment]
        return list(csv.DictReader(f, dialect=dialect))


def evaluate(labels_path: Path, results_path: Path) -> dict:
    """Read labels and match results, return evaluation metrics.

    Returns a dict with keys:
        n_labelled    int   — rows with a valid label
        n_scored      int   — labelled rows whose score is not null
        n_null        int   — labelled rows whose score is null
        n_skipped     int   — rows with an empty label
        n_invalid     int   — rows with a non-empty unrecognised label
        n_unknown     int   — labelled rows with no matching pair in results
        agree_count      int        — number of scored pairs where band == label
        agreement        float      — agree_count / n_scored  (0.0 when n_scored == 0)
        chance_agreement float      — expected agreement by chance from marginals
        kappa            float|None — Cohen's kappa; None when chance_agreement == 1
        matrix           dict       — matrix[label][band] = count  (3×3)
        mean_scores      dict       — {label: mean_score | None}
        disagreements    list       — [{cv, ad, label, band, score, note}]
        null_pairs       list       — [{cv, ad, cv_summary, job_title, label, note}]
        unknown_pairs    list       — rows whose (cv, ad) key is absent from results
    """
    scores = _load_scores(results_path)
    all_rows = _read_labels(labels_path)

    # Normalise labels in-place.
    for r in all_rows:
        r["label"] = r["label"].strip().lower()

    empty = [r for r in all_rows if r["label"] == ""]
    invalid = [r for r in all_rows if r["label"] != "" and r["label"] not in _VALID_LABELS]
    labelled = [r for r in all_rows if r["label"] in _VALID_LABELS]

    n_skipped = len(empty)
    n_invalid = len(invalid)

    if invalid:
        for r in invalid:
            _log.warning(
                "Unknown label %r for %s / %s — row skipped", r["label"], r["cv"], r["ad"]
            )

    scored_pairs: list[dict] = []
    null_pairs: list[dict] = []
    unknown_pairs: list[dict] = []

    for r in labelled:
        score = scores.get((r["cv"], r["ad"]), _MISSING)
        if score is _MISSING:
            unknown_pairs.append(r)
            _log.warning("No result found for %s / %s — row skipped", r["cv"], r["ad"])
        elif score is None:
            null_pairs.append(r)
        else:
            scored_pairs.append({**r, "score": score})

    n_labelled = len(labelled)
    n_scored = len(scored_pairs)
    n_null = len(null_pairs)
    n_unknown = len(unknown_pairs)

    # Confusion matrix: matrix[label][band] = count
    matrix: dict[str, dict[str, int]] = {
        lb: {b: 0 for b in _BANDS} for lb in _BANDS
    }
    agree_count = 0
    disagreements = []
    scores_by_label: dict[str, list[float]] = {lb: [] for lb in _BANDS}

    for p in scored_pairs:
        label = p["label"]
        b = _band(p["score"])
        matrix[label][b] += 1
        scores_by_label[label].append(p["score"])
        if b == label:
            agree_count += 1
        else:
            disagreements.append(
                {
                    "cv": p["cv"],
                    "ad": p["ad"],
                    "label": label,
                    "band": b,
                    "score": p["score"],
                    "note": p.get("note", ""),
                }
            )

    agreement = agree_count / n_scored if n_scored > 0 else 0.0
    chance = _chance_agreement(matrix, n_scored)
    kappa = _cohens_kappa(agreement, chance)

    mean_scores: dict[str, float | None] = {}
    for lb in _BANDS:
        vals = scores_by_label[lb]
        mean_scores[lb] = sum(vals) / len(vals) if vals else None

    return {
        "n_labelled": n_labelled,
        "n_scored": n_scored,
        "n_null": n_null,
        "n_skipped": n_skipped,
        "n_invalid": n_invalid,
        "n_unknown": n_unknown,
        "agree_count": agree_count,
        "agreement": agreement,
        "chance_agreement": chance,
        "kappa": kappa,
        "matrix": matrix,
        "mean_scores": mean_scores,
        "disagreements": disagreements,
        "null_pairs": null_pairs,
        "unknown_pairs": unknown_pairs,
    }


def _render_md(r: dict) -> str:
    lines: list[str] = []
    a = lines.append

    a("# Matching evaluation results\n")

    a("## Summary\n")
    a(f"- Labelled pairs: {r['n_labelled']}")
    a(f"- Scored pairs (non-null): {r['n_scored']}")
    a(f"- Null-score pairs: {r['n_null']}")
    if r["n_skipped"]:
        a(f"- Skipped (empty label): {r['n_skipped']}")
    if r["n_invalid"]:
        a(f"- Invalid label (unrecognised): {r['n_invalid']}")
    if r["n_unknown"]:
        a(f"- Unknown pair (not in results): {r['n_unknown']}")
    a("")

    if r["n_scored"] > 0:
        pct = r["agreement"] * 100
        chance_pct = r["chance_agreement"] * 100
        kappa = r["kappa"]
        kappa_str = f"{kappa:.2f}" if kappa is not None else "— (expected == 1)"
        a(f"**Exact agreement: {pct:.1f}% ({r['agree_count']}/{r['n_scored']})**\n")
        a(f"Chance agreement: {chance_pct:.1f}% · Cohen's kappa: {kappa_str}\n")
        a(f"Score bands: good ≥ {GOOD}, partial ≥ {PARTIAL}, poor < {PARTIAL}\n")

        a("## Confusion matrix\n")
        a("Rows = human label, columns = matcher band.\n")
        header = "| label \\ band |" + "".join(f" {b} |" for b in _BANDS)
        sep = "|---|" + "---|" * len(_BANDS)
        a(header)
        a(sep)
        for lb in _BANDS:
            row = f"| **{lb}** |" + "".join(f" {r['matrix'][lb][b]} |" for b in _BANDS)
            a(row)
        a("")

        a("## Mean score per label\n")
        a("| label | mean score |")
        a("|---|---|")
        for lb in _BANDS:
            ms = r["mean_scores"][lb]
            val = f"{ms:.1f}" if ms is not None else "—"
            a(f"| {lb} | {val} |")
        a("")

    if r["null_pairs"]:
        a("## Null-score pairs\n")
        a("These ads had no must-have skills extracted; the matcher returns no score.\n")
        a("| cv | ad | label | note |")
        a("|---|---|---|---|")
        for p in r["null_pairs"]:
            note = p.get("note", "")
            a(f"| {p['cv']} | {p['ad']} | {p['label']} | {note} |")
        a("")

    if r["disagreements"]:
        a("## Disagreements\n")
        a("| cv | ad | label | band | score | note |")
        a("|---|---|---|---|---|---|")
        for d in r["disagreements"]:
            a(f"| {d['cv']} | {d['ad']} | {d['label']} | {d['band']} | {d['score']:.1f} | {d['note']} |")
        a("")

    return "\n".join(lines)


def main() -> None:
    if not _LABELS_CSV.exists():
        sys.exit(
            f"{_LABELS_CSV} not found. Run python -m matching.eval.make_label_sheet first."
        )
    if not _RESULTS_JSON.exists():
        sys.exit(
            f"{_RESULTS_JSON} not found. Run python -m matching.run_match_tests first."
        )

    r = evaluate(_LABELS_CSV, _RESULTS_JSON)

    print(
        f"Labelled: {r['n_labelled']}  Scored: {r['n_scored']}  Null: {r['n_null']}"
        f"  Skipped: {r['n_skipped']}"
        + (f"  Invalid: {r['n_invalid']}" if r["n_invalid"] else "")
        + (f"  Unknown: {r['n_unknown']}" if r["n_unknown"] else "")
    )
    if r["n_scored"] > 0:
        kappa = r["kappa"]
        kappa_str = f"{kappa:.2f}" if kappa is not None else "n/a"
        print(
            f"Agreement: {r['agreement'] * 100:.1f}% ({r['agree_count']}/{r['n_scored']})"
            f"  Chance: {r['chance_agreement'] * 100:.1f}%"
            f"  Kappa: {kappa_str}"
        )

    md = _render_md(r)
    _HERE.mkdir(parents=True, exist_ok=True)
    _RESULTS_MD.write_text(md, encoding="utf-8")
    print(f"Results written to {_RESULTS_MD}")


if __name__ == "__main__":
    main()
