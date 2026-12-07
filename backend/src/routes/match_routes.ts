import { Router } from "express";
import { current_user, require_user } from "../auth/require_user.ts";
import type { db_client } from "../db.ts";
import { not_found } from "../errors.ts";
import { parse_job_id as parse_id, parse_job_list_params } from "../jobs/job_query.ts";
import {
  find_cv_state,
  find_latest_match,
  job_exists,
  list_matches,
  matches_status_of,
} from "../matches/match_repository.ts";

// Match results (#21). They are computed by the matching worker; the API only
// reads them, see docs/cv-processing.md ("Matches").
export function create_match_router(db: db_client): Router {
  const router = Router();
  const auth = require_user(db);

  // All matches of one of the user's CVs, best first.
  router.get("/cvs/:id/matches", auth, async (req, res) => {
    const id = parse_id(String(req.params.id));
    const cv = await find_cv_state(db, id, current_user(res).id);
    if (!cv) throw not_found(`CV ${id} not found`);

    // Same page / page_size rules as GET /jobs.
    const { page, page_size } = parse_job_list_params({
      page: req.query.page,
      page_size: req.query.page_size,
    });
    const { items, total } = await list_matches(db, cv.id, page, page_size);

    res.json({
      status: matches_status_of(cv),
      data: items,
      pagination: { page, page_size, total, total_pages: Math.ceil(total / page_size) },
    });
  });

  // How the user's newest CV fits one job, for the job details page.
  router.get("/jobs/:id/match", auth, async (req, res) => {
    const job_id = parse_id(String(req.params.id));
    if (!(await job_exists(db, job_id))) throw not_found(`Job ${job_id} not found`);

    const { cv, match } = await find_latest_match(db, current_user(res).id, job_id);
    res.json({
      status: cv ? matches_status_of(cv) : "no_cv",
      cv_id: cv?.id ?? null,
      match: match
        ? { score: match.score, ...(match.result as object), computed_at: match.computed_at }
        : null,
    });
  });

  return router;
}
