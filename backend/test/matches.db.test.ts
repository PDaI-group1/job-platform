// Match results (#21) against the test database, written by a simulated worker
// with the SQL from docs/cv-processing.md ("Matches").
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { create_pool } from "../src/db.ts";
import { create_test_user, type test_user } from "./helpers/auth.ts";
import { test_database_url, use_test_database } from "./helpers/database.ts";
import { fictional_cv_lines, make_pdf } from "./helpers/pdf.ts";
import { sample_match_results, sample_profile } from "./helpers/profiles.ts";
import { claim_cv, save_matches, save_profile } from "./helpers/worker.ts";

type result = { score: number | null } & Record<string, unknown>;
const with_score = (score: number | null): result => ({ ...sample_match_results[0], score });

describe.skipIf(!test_database_url)("match results", () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof create_app>;
  let me: test_user;
  let job_ids: number[];

  const upload_cv = async (user: test_user = me) =>
    (
      await request(app)
        .post("/cvs")
        .set(user.auth)
        .attach("file", await make_pdf([fictional_cv_lines.join("\n")]), {
          filename: "cv.pdf",
          contentType: "application/pdf",
        })
    ).body as { id: number };

  // Upload and let the simulated worker finish the profile.
  const cv_with_profile = async () => {
    const cv = await upload_cv();
    const claim = (await claim_cv(pool))!;
    await save_profile(pool, claim, sample_profile, "test-model");
    return cv;
  };

  beforeAll(async () => {
    pool = create_pool(use_test_database());
    app = create_app({ db: pool, cors_origins: [] });
    job_ids = (
      await pool.query<{ id: number }>("SELECT id FROM jobs WHERE is_active ORDER BY id LIMIT 3")
    ).rows.map((r) => Number(r.id));
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM cvs");
    me = await create_test_user(app);
  });

  afterAll(async () => {
    await pool?.query("DELETE FROM users WHERE nickname LIKE 'test\\_%'");
    await pool?.end();
  });

  it("reports the state before the matches exist", async () => {
    const cv = await upload_cv();
    const waiting = await request(app).get(`/cvs/${cv.id}/matches`).set(me.auth);
    expect(waiting.status).toBe(200);
    expect(waiting.body).toMatchObject({ status: "waiting_for_profile", data: [] });

    const claim = (await claim_cv(pool))!;
    await save_profile(pool, claim, sample_profile, "test-model");
    const pending = await request(app).get(`/cvs/${cv.id}/matches`).set(me.auth);
    expect(pending.body).toMatchObject({ status: "pending", data: [] });
  });

  it("lists matches best first, jobs without a score last", async () => {
    const cv = await cv_with_profile();
    expect(
      await save_matches(
        pool,
        cv.id,
        [
          { job_id: job_ids[0]!, result: with_score(40) },
          { job_id: job_ids[1]!, result: with_score(null) },
          { job_id: job_ids[2]!, result: with_score(85.5) },
        ],
        "all-MiniLM-L6-v2",
      ),
    ).toBe(true);

    const res = await request(app).get(`/cvs/${cv.id}/matches`).set(me.auth);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ready");
    expect(res.body.data.map((m: { job: { id: number } }) => m.job.id)).toEqual([
      job_ids[2],
      job_ids[0],
      job_ids[1],
    ]);
    expect(res.body.data[0]).toMatchObject({
      score: 85.5,
      job: { id: job_ids[2], title: expect.any(String), url: expect.any(String) },
    });
    expect(res.body.pagination).toEqual({ page: 1, page_size: 20, total: 3, total_pages: 1 });
  });

  it("shows the newest CV's match on a job, with skills detail", async () => {
    const cv = await cv_with_profile();
    await save_matches(pool, cv.id, [{ job_id: job_ids[0]!, result: with_score(72) }], "m");

    const res = await request(app).get(`/jobs/${job_ids[0]}/match`).set(me.auth);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ready", cv_id: cv.id });
    expect(res.body.match).toMatchObject({
      score: 72,
      must_have: expect.any(Array),
      nice_to_have: expect.any(Array),
      languages: expect.any(Array),
    });
    expect(res.body.match.must_have[0]).toMatchObject({ skill: expect.any(Array), status: expect.any(String) });

    const other_job = await request(app).get(`/jobs/${job_ids[1]}/match`).set(me.auth);
    expect(other_job.body).toMatchObject({ status: "ready", match: null });
  });

  it("says no_cv when the user has not uploaded a CV, and 404 for an unknown job", async () => {
    const no_cv = await request(app).get(`/jobs/${job_ids[0]}/match`).set(me.auth);
    expect(no_cv.body).toEqual({ status: "no_cv", cv_id: null, match: null });

    const unknown = await request(app).get("/jobs/999999999/match").set(me.auth);
    expect(unknown.status).toBe(404);
  });

  it("keeps matches private to the CV owner", async () => {
    const cv = await cv_with_profile();
    const other = await create_test_user(app);

    const res = await request(app).get(`/cvs/${cv.id}/matches`).set(other.auth);
    expect(res.status).toBe(404);
    expect((await request(app).get(`/cvs/${cv.id}/matches`)).status).toBe(401);
  });

  it("drops the matches when the CV is deleted, also while they are written", async () => {
    const cv = await cv_with_profile();
    await save_matches(pool, cv.id, [{ job_id: job_ids[0]!, result: with_score(50) }], "m");

    await request(app).delete(`/cvs/${cv.id}`).set(me.auth).expect(204);

    const left = await pool.query("SELECT 1 FROM cv_job_matches WHERE cv_id = $1", [cv.id]);
    expect(left.rowCount).toBe(0);
    // A worker finishing after the delete gets a foreign key error and drops its results.
    expect(await save_matches(pool, cv.id, [{ job_id: job_ids[1]!, result: with_score(60) }], "m")).toBe(false);
  });
});
