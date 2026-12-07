import { readFileSync } from "node:fs";

// A real profile produced by matching/cv_extract.py for a made-up CV.
export const sample_profile = Object.values(
  JSON.parse(
    readFileSync(new URL("../../../matching/cv_test_results.json", import.meta.url), "utf8"),
  ) as Record<string, unknown>,
)[0];

// Real MatchResult objects from matching/match_results.json (made-up CVs and
// public job ads), without the file names the test runner adds.
const pairs = (
  JSON.parse(
    readFileSync(new URL("../../../matching/match_results.json", import.meta.url), "utf8"),
  ) as { pairs: Record<string, unknown>[] }
).pairs;

export const sample_match_results = pairs.slice(0, 3).map(({ cv: _cv, ad: _ad, ...result }) => result);
