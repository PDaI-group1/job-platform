# Matching evaluation

Manual evaluation of the CV–job matcher against labelled pairs.

## Labelling rules

Assign one of three labels to each CV–job pair:

| Label | Meaning |
|---|---|
| `good` | Most or all must-have skills are present in the CV |
| `partial` | Some must-have skills match, or the CV is in the right field but has clear gaps |
| `poor` | Few or no must-have skills match, or the CV is in a different field |

**Guidelines:**

- **Label without looking at the scores.** The purpose is to check whether the matcher agrees with human judgement, so look only at the CV and job ad when you assign a label.
- **Skills only.** The score is based on skills; seniority is not part of the label. If seniority is the main issue, put it in the `note` column instead.
- **Null-score pairs.** Some ads have no must-have skills extracted (experience- or communication-based roles). You can still label them; they will be reported separately and will not count toward the agreement percentage.
- Leave the `label` column empty to skip a pair.

## How to run

### 1. Generate the label sheet

```bash
python -m matching.eval.make_label_sheet
```

Creates `matching/eval/labels.csv` with one row per CV–job pair (50 rows for 5 CVs × 10 ads). The file includes `cv_summary` and `job_title` columns to help you identify the pair quickly.

**The script refuses to overwrite an existing file.** Delete `labels.csv` first if you need to regenerate it.

### 2. Fill in labels

Open `matching/eval/labels.csv` in a spreadsheet or text editor and fill in the `label` column (`good`, `partial`, or `poor`) for each row. Add optional notes in the `note` column.

### 3. Run the evaluation

```bash
python -m matching.eval.evaluate
```

Reads `labels.csv` and `matching/match_results.json`, prints a summary to stdout, and writes the full report to `matching/eval/results.md`.

## Score bands

The matcher assigns numeric scores (0–100). The evaluation maps them to the same three bands:

| Band | Score range |
|---|---|
| `good` | ≥ 70 |
| `partial` | ≥ 40 and < 70 |
| `poor` | < 40 |

These thresholds are defined as constants at the top of `evaluate.py` (`GOOD = 70`, `PARTIAL = 40`) and were set before looking at the results.
