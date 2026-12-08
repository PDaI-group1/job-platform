"""
Generate a CSV template for manual labelling of CV–job match quality.

Usage:
    python -m matching.eval.make_label_sheet

Reads  matching/match_results.json
Writes matching/eval/labels.csv  (refuses to overwrite an existing file)

The CSV has columns:
    cv          — CV filename
    ad          — ad filename
    cv_summary  — human-readable role derived from the CV filename
    job_title   — job title read from the first line of the ad file
    label       — empty; fill in: good / partial / poor
    note        — empty; optional free text
"""

from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

_HERE = Path(__file__).parent
_MATCHING = _HERE.parent
_RESULTS = _MATCHING / "match_results.json"
_ADS_DIR = _MATCHING / "test_ads"
_LABELS_CSV = _HERE / "labels.csv"


def _cv_summary(filename: str) -> str:
    """Derive a readable role name from a CV filename.

    "001_junior_developer_fi.txt" → "junior developer"
    """
    stem = Path(filename).stem                       # "001_junior_developer_fi"
    stem = re.sub(r"^\d+_", "", stem)                # "junior_developer_fi"
    stem = re.sub(r"_(fi|en|sv|mixed)$", "", stem)   # "junior_developer"
    return stem.replace("_", " ")


def _job_title(ad_filename: str) -> str:
    """Read the job title from the first line of an ad file.

    First line format: "Title: AI Architect "
    """
    path = _ADS_DIR / ad_filename
    first_line = path.read_text(encoding="utf-8").splitlines()[0]
    return re.sub(r"^Title:\s*", "", first_line).strip()


def main() -> None:
    if not _RESULTS.exists():
        sys.exit(f"match_results.json not found at {_RESULTS}. Run matching.run_match_tests first.")

    if _LABELS_CSV.exists():
        sys.exit(
            f"{_LABELS_CSV} already exists. Delete it first if you want to regenerate it."
        )

    data = json.loads(_RESULTS.read_text(encoding="utf-8"))
    pairs = data["pairs"]

    rows = sorted(
        [
            {
                "cv": p["cv"],
                "ad": p["ad"],
                "cv_summary": _cv_summary(p["cv"]),
                "job_title": _job_title(p["ad"]),
                "label": "",
                "note": "",
            }
            for p in pairs
        ],
        key=lambda r: (r["cv"], r["ad"]),
    )

    _HERE.mkdir(parents=True, exist_ok=True)
    with _LABELS_CSV.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f, fieldnames=["cv", "ad", "cv_summary", "job_title", "label", "note"]
        )
        writer.writeheader()
        writer.writerows(rows)

    print(f"Written {len(rows)} rows to {_LABELS_CSV}")
    print("Fill in the 'label' column (good / partial / poor) for each row.")
    print("Add notes in the 'note' column if useful (e.g. seniority mismatch).")


if __name__ == "__main__":
    main()
