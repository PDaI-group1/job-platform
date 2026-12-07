import { readFileSync } from "node:fs";

// A real profile produced by matching/cv_extract.py for a made-up CV.
export const sample_profile = Object.values(
  JSON.parse(
    readFileSync(new URL("../../../matching/cv_test_results.json", import.meta.url), "utf8"),
  ) as Record<string, unknown>,
)[0];
