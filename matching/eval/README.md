# Matching evaluation

Manual evaluation of the CV–job matcher against labelled pairs.

Ads 001 and 002 and CV 001 are in Finnish; they were labelled from a machine translation.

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

## Findings

**Agreement 50%, chance ~41%, kappa ~0.15 — weak.**

The matcher mostly scores below the human label: 15 of 20 disagreements have the human label above the matcher band. Mean scores by human label: good 52, partial 18.5, poor 20 — the matcher finds the strongest matches but cannot separate partial from poor.

Seniority is ignored by design; it explains 3 disagreements (noted in labels.csv).

10 of 50 pairs have no score (ads 004 and 006 have no must-have skills extracted; see below).

**Analyzed disagreements:**

*Senior data scientist × AI Architect (human: good, score 20):* Python and AWS matched (2/8 must-haves), but the role requires GenAI infrastructure tools — LangChain, Semantic Kernel, MLOps — which the CV lacks.

*Embedded engineer × Design Verification Engineer (human: good, score 9):* Only C matched (1/9 must-haves). The role is a specialist IC/ASIC discipline (UVM, SystemVerilog, RTL, constrained random verification); the CV covers firmware and MCUs. ARM microcontrollers reached similarity 0.55, just below the partial threshold of 0.60.

By the labeling rules (good = most must-haves present), these two pairs are closer to poor. The human label likely gave credit for being in a related field. This is a labeling inconsistency, not a matcher error. The labels were left unchanged to keep the evaluation blind.

*DevOps engineer × Data Science staff (human: poor, score 60):* The extraction returned only 2 must-haves — Python and an ML stack. Python matched, inflating the score despite the CV having no ML depth. The thin extraction is the root cause, not the matching step.

*4 of 5 CVs × Engineering Manager (human: partial, scores 0–7):* The 4 must-haves (Leadership, Software development, Backend development, Production environments) are abstract competencies that never appear as skills in any CV, so all score 0 on must-haves. The partial label reflects that IC engineers are in the right field; the matcher has no way to express that.

*Ad 004 (Principal Engineer, Platform) — no must-have skills extracted:* The role is defined by platform architecture experience and seniority, not named tools. The only stated requirement is a broad competency (distributed systems), which wasn't extracted as a skill. The only nice-to-have extracted is ClickHouse/BigQuery/Snowflake.

## Limitations

- One labeler, so inter-rater agreement is unknown.
- 40 scored pairs (5 synthetic CVs × 8 ads with must-haves); too small to draw strong conclusions.
- All 5 CVs are synthetic; real-world CVs may expose different failure modes.
- Finnish ads 001 and 002 and Finnish CV 001 were labelled from machine translation; translation errors may affect label accuracy.
- Score thresholds (`GOOD = 70`, `PARTIAL = 40`) and embedding thresholds (`MATCH = 0.75`, `PARTIAL = 0.60`) are both provisional.
