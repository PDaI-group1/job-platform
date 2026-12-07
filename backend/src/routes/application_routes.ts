import { Router } from "express";
import {
  application_statuses,
  delete_application,
  find_application,
  list_applications,
  upsert_application,
  type application_change,
  type application_status,
} from "../applications/application_repository.ts";
import { read_json_body, type json_body } from "../auth/auth_input.ts";
import { current_user, require_user } from "../auth/require_user.ts";
import type { db_client } from "../db.ts";
import { invalid_parameter, not_found } from "../errors.ts";
import { parse_job_id as parse_id } from "../jobs/job_query.ts";

export const max_note_length = 1000;

function read_status(value: unknown, name = "status"): application_status {
  if (typeof value !== "string" || !application_statuses.includes(value as application_status)) {
    throw invalid_parameter(name, `${name} must be one of: ${application_statuses.join(", ")}`);
  }
  return value as application_status;
}

function read_change(body: json_body): application_change {
  const change: application_change = {};
  if (body.status !== undefined) change.status = read_status(body.status);
  if (body.note !== undefined) {
    if (body.note === null) {
      change.note = null;
    } else if (typeof body.note !== "string" || [...body.note].length > max_note_length) {
      throw invalid_parameter("note", `note must be a string of at most ${max_note_length} characters, or null`);
    } else {
      const note = body.note.trim();
      change.note = note === "" ? null : note;
    }
  }
  return change;
}

// Saved jobs and application tracking (#24, #25), keyed by the job id.
export function create_application_router(db: db_client): Router {
  const router = Router();
  router.use("/applications", require_user(db));

  router.get("/applications", async (req, res) => {
    const raw = req.query.status;
    const status = raw === undefined || raw === "" ? undefined : read_status(raw);
    res.json({ data: await list_applications(db, current_user(res).id, status) });
  });

  router.get("/applications/:job_id", async (req, res) => {
    const job_id = parse_id(String(req.params.job_id));
    const found = await find_application(db, current_user(res).id, job_id);
    if (!found) throw not_found(`Job ${job_id} is not saved`);
    res.json(found);
  });

  // Save a job (empty body) or change its status / note.
  router.put("/applications/:job_id", async (req, res) => {
    const job_id = parse_id(String(req.params.job_id));
    const change = read_change(req.body === undefined ? {} : read_json_body(req));
    const user_id = current_user(res).id;

    let created: boolean;
    try {
      created = await upsert_application(db, user_id, job_id, change);
    } catch (error) {
      if ((error as { code?: string }).code === "23503") throw not_found(`Job ${job_id} not found`);
      throw error;
    }
    res.status(created ? 201 : 200).json(await find_application(db, user_id, job_id));
  });

  router.delete("/applications/:job_id", async (req, res) => {
    const job_id = parse_id(String(req.params.job_id));
    if (!(await delete_application(db, current_user(res).id, job_id))) {
      throw not_found(`Job ${job_id} is not saved`);
    }
    res.status(204).end();
  });

  return router;
}
