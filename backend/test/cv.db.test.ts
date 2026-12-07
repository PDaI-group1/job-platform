// CV flow against a real PostgreSQL with all migrations, plus a simulated
// worker (test/helpers/worker.ts, SQL from docs/cv-processing.md).
// These tests write and delete rows, so they need a separate test database:
// TEST_DATABASE_URL locally, the throwaway CI database in CI.
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { create_pool } from "../src/db.ts";
import { cv_failed_message } from "../src/routes/cv_routes.ts";
import { create_test_user, type test_user } from "./helpers/auth.ts";
import { test_database_url, use_test_database } from "./helpers/database.ts";
import { fictional_cv_lines, make_pdf } from "./helpers/pdf.ts";
import { sample_profile } from "./helpers/profiles.ts";
import { claim_cv, reset_stuck, save_failure, save_profile } from "./helpers/worker.ts";

const pdf_type = { filename: "Maija_Esimerkki_CV.pdf", contentType: "application/pdf" };

describe.skipIf(!test_database_url)("CV API with database and simulated worker", () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof create_app>;
  let me: test_user;

  const upload = async (user: test_user = me, lines = fictional_cv_lines) =>
    request(app)
      .post("/cvs")
      .set(user.auth)
      .attach("file", await make_pdf([lines.join("\n")]), pdf_type);

  const row = async (id: number) =>
    (await pool.query("SELECT * FROM cvs WHERE id = $1", [id])).rows[0] as
      | Record<string, unknown>
      | undefined;

  beforeAll(async () => {
    pool = create_pool(use_test_database());
    app = create_app({ db: pool, cors_origins: [] });
  });

  // The simulated worker takes the oldest pending CV, so every test starts
  // without CVs, and with a fresh user.
  beforeEach(async () => {
    await pool.query("DELETE FROM cvs");
    me = await create_test_user(app);
  });

  afterAll(async () => {
    await pool?.query("DELETE FROM users WHERE nickname LIKE 'test\\_%'");
    await pool?.end();
  });

  it("stores the extracted text as pending for the logged-in user", async () => {
    const res = await upload();

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      status: "pending",
      text_length: expect.any(Number),
      created_at: expect.any(String),
    });

    const stored = (await row(res.body.id))!;
    expect(stored.profile_status).toBe("pending");
    expect(Number(stored.user_id)).toBe(me.id);
    // Every line is kept with its line break. Empty lines are not: in a PDF they
    // are only vertical space, not text.
    expect(stored.text).toBe(fictional_cv_lines.filter(Boolean).join("\n"));
    expect([...(stored.text as string)].length).toBe(res.body.text_length);
    // No file name, no PDF.
    expect(JSON.stringify(stored)).not.toContain("Maija_Esimerkki_CV");
  });

  it("lists only the user's own CVs, newest first", async () => {
    const other = await create_test_user(app);
    const first = (await upload()).body;
    const second = (await upload()).body;
    await upload(other);

    const res = await request(app).get("/cvs").set(me.auth);

    expect(res.status).toBe(200);
    expect(res.body.data.map((cv: { id: number }) => cv.id)).toEqual([second.id, first.id]);
  });

  it("shows pending → processing → done and returns the profile only when done", async () => {
    const { body: created } = await upload();
    const get = () => request(app).get(`/cvs/${created.id}`).set(me.auth);

    const pending = await get();
    expect(pending.status).toBe(200);
    expect(pending.body).toMatchObject({ id: created.id, status: "pending", profile: null, error: null });

    const claim = (await claim_cv(pool))!;
    expect(claim).toMatchObject({ id: created.id, attempts: 1 });
    expect(claim.text).toContain("Ohjelmistokehittäjä / Software Developer, Jyväskylä");
    expect((await get()).body).toMatchObject({ status: "processing", profile: null });

    expect(await save_profile(pool, claim, sample_profile, "test-model")).toBe(1);

    const done = await get();
    expect(done.body).toMatchObject({ status: "done", error: null });
    expect(done.body.profile).toEqual(sample_profile);
    expect(done.body).not.toHaveProperty("profile_model");
    expect((await row(created.id))!.profile_model).toBe("test-model");
  });

  it("shows a user-friendly message for failed, not the worker's reason", async () => {
    const { body: created } = await upload();
    const claim = (await claim_cv(pool))!;
    expect(await save_failure(pool, claim, "APIError 503: model overloaded", "test-model")).toBe(1);

    const res = await request(app).get(`/cvs/${created.id}`).set(me.auth);

    expect(res.body).toMatchObject({ status: "failed", profile: null, error: cv_failed_message });
    expect(JSON.stringify(res.body)).not.toContain("overloaded");
  });

  it("does not let another user read or delete the CV", async () => {
    const { body: mine } = await upload();
    const other = await create_test_user(app);

    const read = await request(app).get(`/cvs/${mine.id}`).set(other.auth);
    const del = await request(app).delete(`/cvs/${mine.id}`).set(other.auth);

    expect(read.status).toBe(404);
    expect(del.status).toBe(404);
    expect(await row(mine.id)).toBeDefined();
  });

  it("deletes the CV completely", async () => {
    const { body: created } = await upload();

    expect((await request(app).delete(`/cvs/${created.id}`).set(me.auth)).status).toBe(204);
    expect(await row(created.id)).toBeUndefined();
    expect((await request(app).get(`/cvs/${created.id}`).set(me.auth)).status).toBe(404);
    expect((await request(app).delete(`/cvs/${created.id}`).set(me.auth)).status).toBe(404);
  });

  it("worker drops its result when the CV was deleted during processing", async () => {
    const { body: created } = await upload();
    const claim = (await claim_cv(pool))!;

    await request(app).delete(`/cvs/${created.id}`).set(me.auth).expect(204);

    expect(await save_profile(pool, claim, sample_profile, "test-model")).toBe(0);
    expect(await row(created.id)).toBeUndefined();
  });

  it("a late result of a stuck attempt cannot overwrite the retry", async () => {
    const { body: created } = await upload();
    const first = (await claim_cv(pool))!;
    expect(await reset_stuck(pool)).toBe(1);
    const second = (await claim_cv(pool))!;
    expect(second).toMatchObject({ id: created.id, attempts: 2 });

    expect(await save_profile(pool, second, sample_profile, "model-of-retry")).toBe(1);
    expect(await save_failure(pool, first, "late timeout of attempt 1", "old-model")).toBe(0);

    const stored = (await row(created.id))!;
    expect(stored).toMatchObject({ profile_status: "done", profile_model: "model-of-retry", attempts: 2 });
  });

  it("two workers never claim the same CV (SKIP LOCKED)", async () => {
    await upload();
    await upload();
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query("BEGIN");
      await b.query("BEGIN");
      const claim_a = await claim_cv(a);
      const claim_b = await claim_cv(b);
      expect(claim_a?.id).toBeDefined();
      expect(claim_b?.id).toBeDefined();
      expect(claim_a!.id).not.toBe(claim_b!.id);
    } finally {
      await a.query("ROLLBACK");
      await b.query("ROLLBACK");
      a.release();
      b.release();
    }
  });

  it("keeps the jobs API working next to the CV tables", async () => {
    const res = await request(app).get("/jobs?page_size=1");
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBeGreaterThan(0);
  });
});
