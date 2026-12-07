import type { db_client } from "../db.ts";

// State of the matches of a CV, for the frontend:
//   waiting_for_profile  the worker has not finished the CV profile yet
//   profile_failed       no profile, so no matches
//   pending              profile done, matches not computed yet
//   ready                matches computed (the list may still be empty)
export type matches_status = "waiting_for_profile" | "profile_failed" | "pending" | "ready";

type cv_state = { profile_status: string; matches_updated_at: Date | null };

export function matches_status_of(cv: cv_state): matches_status {
  if (cv.profile_status === "failed") return "profile_failed";
  if (cv.profile_status !== "done") return "waiting_for_profile";
  return cv.matches_updated_at ? "ready" : "pending";
}

export type match_list_item = {
  job: {
    id: number;
    title: string;
    company_name: string | null;
    location: string | null;
    remote_type: string | null;
    employment_type: string | null;
    url: string;
    published_at: Date | null;
  };
  score: number | null;
  note: string | null;
  computed_at: Date;
};

// The owner's CV with what is needed to describe its matches, or null.
export async function find_cv_state(
  db: db_client,
  cv_id: string,
  user_id: number,
): Promise<(cv_state & { id: number }) | null> {
  const result = await db.query<cv_state & { id: number }>(
    "SELECT id, profile_status, matches_updated_at FROM cvs WHERE id = $1 AND user_id = $2",
    [cv_id, user_id],
  );
  return result.rows[0] ?? null;
}

// Matches with active jobs, best first; jobs without a score after the scored ones.
export async function list_matches(
  db: db_client,
  cv_id: number,
  page: number,
  page_size: number,
): Promise<{ items: match_list_item[]; total: number }> {
  const [count, rows] = await Promise.all([
    db.query<{ total: number }>(
      `SELECT count(*)::int AS total
       FROM cv_job_matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.cv_id = $1 AND j.is_active`,
      [cv_id],
    ),
    db.query<match_list_item>(
      `SELECT json_build_object(
                'id', j.id, 'title', j.title, 'company_name', j.company_name,
                'location', j.location, 'remote_type', j.remote_type,
                'employment_type', j.employment_type, 'url', j.url,
                'published_at', j.published_at) AS job,
              m.score, m.result->>'note' AS note, m.computed_at
       FROM cv_job_matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.cv_id = $1 AND j.is_active
       ORDER BY m.score DESC NULLS LAST, j.published_at DESC NULLS LAST, j.id DESC
       LIMIT $2 OFFSET $3`,
      [cv_id, page_size, (page - 1) * page_size],
    ),
  ]);
  return { items: rows.rows, total: count.rows[0]?.total ?? 0 };
}

// The user's newest CV and, if computed, its match with one job.
export async function find_latest_match(
  db: db_client,
  user_id: number,
  job_id: string,
): Promise<{
  cv: (cv_state & { id: number }) | null;
  match: { score: number | null; result: unknown; computed_at: Date } | null;
}> {
  const cv = await db.query<cv_state & { id: number }>(
    `SELECT id, profile_status, matches_updated_at FROM cvs
     WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [user_id],
  );
  const latest = cv.rows[0] ?? null;
  if (!latest) return { cv: null, match: null };

  const match = await db.query<{ score: number | null; result: unknown; computed_at: Date }>(
    "SELECT score, result, computed_at FROM cv_job_matches WHERE cv_id = $1 AND job_id = $2",
    [latest.id, job_id],
  );
  return { cv: latest, match: match.rows[0] ?? null };
}

export async function job_exists(db: db_client, job_id: string): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM jobs WHERE id = $1", [job_id]);
  return (result.rowCount ?? 0) > 0;
}
